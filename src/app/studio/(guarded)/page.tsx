import { SignOutButton } from "@/components/studio/passkey-forms";
import { StudioFrame } from "@/components/studio/studio-frame";
import { requireOwner } from "@/server/auth/session";

export default async function StudioPage() {
  await requireOwner();
  return (
    <StudioFrame title="Notes" actions={<SignOutButton />}>
      <p className="t-lede">You are signed in. The note list arrives with the editor.</p>
    </StudioFrame>
  );
}
