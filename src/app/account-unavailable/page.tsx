import Link from "next/link";
export default function AccountUnavailable() {
  return (
    <main className="mx-auto max-w-lg space-y-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Account unavailable</h1>
      <p>
        Your customer workspace is unavailable. Contact support if you need help
        with your account.
      </p>
      <Link href="/" className="underline">
        Back to home
      </Link>
    </main>
  );
}
