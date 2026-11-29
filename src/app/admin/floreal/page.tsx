import type { Metadata } from "next";
import { FlorealPage } from "@/components/admin/Floreal";

export const metadata: Metadata = { title: "Floreal obuna · Admin" };

export default function Page() {
  return <FlorealPage />;
}
