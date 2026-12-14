import { AdminApp } from "@/components/admin/admin-app";

/** /admin: only for Config.authority and wallets on Config.admins (the backend checks every call). */
export default function Admin() {
  return <AdminApp />;
}
