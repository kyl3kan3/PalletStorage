import Link from "next/link";
export default function NotFound() {
  return <main className="door"><h1>Not found</h1><p>That page does not exist, or your login cannot see it.</p><Link className="btn main" href="/">Go to the start</Link></main>;
}
