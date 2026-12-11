import { requireOwner } from "@/server/auth/session";

export default async function StudioPage() {
  await requireOwner();
  return (
    <main className="flex flex-col gap-4 pt-[clamp(40px,5.5vw,84px)] pb-[clamp(48px,6vw,88px)]">
      <h1 className="t-h2">Studio</h1>
      <p className="t-lede">You are signed in. The note list arrives with the editor.</p>
    </main>
  );
}
