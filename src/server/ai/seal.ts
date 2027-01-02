import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";

// 사용자의 제공사 키를 공개 키로 잠근다. 웹 서버는 잠글 수만 있고, 여는 키는 작업자만 읽는다.
const b64 = (b: Buffer) => b.toString("base64url"), raw = (s: string) => Buffer.from(s, "base64url");
const spki = (k: KeyObject) => k.export({ type: "spki", format: "der" }), pub = (s: string) => createPublicKey({ key: raw(s), type: "spki", format: "der" }), priv = (s: string) => createPrivateKey({ key: raw(s), type: "pkcs8", format: "der" });
const derive = (privateKey: KeyObject, publicKey: KeyObject, salt: Buffer) => Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey, publicKey }), salt, "story-ai connection key", 32));

export const makeSealKey = () => b64(generateKeyPairSync("x25519").privateKey.export({ type: "pkcs8", format: "der" }));
export const publicOf = (secretKey: string) => b64(spki(createPublicKey(priv(secretKey))));
/** bind가 달라지면 열리지 않는다. 저장된 주소만 바꿔 키를 다른 서버로 빼돌리지 못하게 한다. */
export function seal(publicKey: string, text: string, bind: string): string {
  const one = generateKeyPairSync("x25519"), from = spki(one.publicKey), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", derive(one.privateKey, pub(publicKey), from), iv); c.setAAD(Buffer.from(bind));
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]); return [from, iv, c.getAuthTag(), body].map(b64).join(".");
}
export function unseal(secretKey: string, sealed: string, bind: string): string {
  const [from, iv, tag, body] = sealed.split(".").map(raw), d = createDecipheriv("aes-256-gcm", derive(priv(secretKey), createPublicKey({ key: from, type: "spki", format: "der" }), from), iv); d.setAAD(Buffer.from(bind)); d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}
