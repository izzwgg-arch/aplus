"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { AUTH_REQUESTS_KEY } from "@/lib/authorizationAccess";
import { RequestList } from "./RequestList";
import { REQUESTS_API, callApi, type RequestsResponse } from "./shared";

/** One child's requests, on their Authorizations tab. Hidden without the permission. */
export function ClientRequests({ clientId }: { clientId: string }) {
  const router = useRouter();
  const { can } = usePermissions();
  const allowed = can(AUTH_REQUESTS_KEY);
  const { data } = useQuery<RequestsResponse>({
    queryKey: ["authorization-requests", "client", clientId],
    queryFn: () => callApi(`${REQUESTS_API}?clientId=${encodeURIComponent(clientId)}`),
    enabled: allowed,
  });
  if (!allowed || !data) return null;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">Requests sent to insurance</h3>
        <Link href={`/authorization-requests?new=1&clientId=${clientId}`} className="btn-secondary inline-flex items-center gap-1.5 text-sm"><Send className="h-4 w-4" /> Send request</Link>
      </div>
      {data.requests.length ? <RequestList hideChild requests={data.requests} onOpen={(id) => router.push(`/authorization-requests?id=${id}`)} /> : <p className="text-xs text-zinc-500">None yet.</p>}
    </section>
  );
}
