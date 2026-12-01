import { Outlet, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/risks")({
  component: () => <Outlet />,
});
