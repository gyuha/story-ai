import { Space } from "../../../../ui/space.tsx";
export default async function Page({ params }: { params: Promise<{ work: string }> }) { return <Space workId={(await params).work} />; }
