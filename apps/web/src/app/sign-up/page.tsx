import type { Metadata } from "next";
import { AuthPage } from "@/components/auth/AuthPage";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return <AuthPage mode="sign-up" />;
}
