import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/controls")({
  validateSearch: (search: Record<string, unknown>): { card?: string } => ({
    card: typeof search.card === "string" ? search.card.slice(0, 80) : undefined,
  }),
  beforeLoad: ({ search }) => {
    if (search.card) throw redirect({ to: "/controls/$id", params: { id: search.card } });
  },
  component: () => <Outlet />,
});
