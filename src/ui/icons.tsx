import { BookAIcon, BookMarkedIcon, CalendarDaysIcon, CircleDashedIcon, FlagIcon, ImageIcon, LibraryIcon, MapPinIcon, PackageIcon, PenLineIcon, ScaleIcon, SearchIcon, SettingsIcon, SproutIcon, UserRoundIcon, type LucideIcon } from "lucide-react";

/** 메뉴와 설정 종류의 아이콘. 어디서 보여도 같은 그림을 쓴다. 색은 globals.css의 data-sec가 정한다. 뜻은 늘 옆의 글이 전한다. */
const SEC: Record<string, LucideIcon> = { write: PenLineIcon, plot: SproutIcon, bible: BookMarkedIcon, research: LibraryIcon, image: ImageIcon, search: SearchIcon, settings: SettingsIcon };
const KIND: Record<string, LucideIcon> = { character: UserRoundIcon, place: MapPinIcon, item: PackageIcon, faction: FlagIcon, term: BookAIcon, event: CalendarDaysIcon, rule: ScaleIcon };
export const SecTile = ({ k }: { k: string }) => { const I = SEC[k]; return I ? <span className="tile" data-sec={k} aria-hidden><I /></span> : null; };
export const KindIcon = ({ k }: { k: string }) => { const I = KIND[k] ?? CircleDashedIcon; return <I />; };
