import { Suspense } from "react";
import AgentChatWorkspace from "@/components/chat/AgentChatWorkspace";
import { LoadingState } from "@/components/ui";

export default function MessagesPage() {
  return (
    <Suspense fallback={<LoadingState label="Opening chat" />}>
      <AgentChatWorkspace />
    </Suspense>
  );
}
