import { redirect } from "next/navigation";

/** The deChat AI assistant chat is switched off (replaced by the AI stand-in); its code stays in components/assistant.tsx. */
export default function AiPage() {
  redirect("/");
}
