"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Flame, LogOut, MapPin, PackageCheck, ShieldCheck, Store, MessageSquareText, User } from "lucide-react";
import type { UserProfile } from "@/lib/types";

interface NavbarProps {
  user: UserProfile | null;
  onProfileClick?: () => void;
}

export function Navbar({ user, onProfileClick }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const navItems = [
    { href: "/", label: "Genie Chat", icon: MessageSquareText },
    { href: "/restaurants", label: "Restaurants", icon: Store },
    { href: "/orders", label: "Orders", icon: PackageCheck },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[#e7e5df] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-bold tracking-tight text-[#16171d]">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f2542d] text-white shadow-sm">
              <Flame className="h-4.5 w-4.5" />
            </span>
            <span className="text-lg">
              Twiggy <span className="text-[#f2542d]">Genie</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-[#fff1ec] text-[#dc431e]"
                      : "text-[#585b68] hover:bg-[#f2f0ea] hover:text-[#16171d]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {user ? (
            <>
              <div className="hidden items-center gap-1.5 rounded-full border border-[#e7e5df] bg-[#faf9f6] px-2.5 py-1 text-xs font-medium text-[#424552] sm:flex">
                <MapPin className="h-3.5 w-3.5 text-[#f2542d]" />
                <span>{user.city}</span>
              </div>

              <button
                onClick={onProfileClick}
                className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                title="Active safety profile"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="capitalize">{user.diet}</span>
                {user.allergens.length > 0 && (
                  <span className="hidden text-emerald-700 sm:inline">
                    • No {user.allergens.join(", ")}
                  </span>
                )}
              </button>

              <button
                onClick={onProfileClick}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#16171d] text-xs font-bold text-white transition hover:bg-[#2d2f3a]"
                title={`${user.name} (${user.email})`}
              >
                {user.name.slice(0, 1).toUpperCase()}
              </button>

              <button
                onClick={handleLogout}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e7e5df] text-[#646775] transition hover:bg-[#f2f0ea] hover:text-[#16171d]"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="flex items-center gap-1.5 rounded-lg bg-[#f2542d] px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-[#dc431e]"
            >
              <User className="h-4 w-4" />
              Sign in
            </Link>
          )}
        </div>
      </div>

      {/* Mobile nav */}
      <nav className="flex items-center gap-1 border-t border-[#efede7] px-3 py-1.5 md:hidden">
        {navItems.map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium ${
                active ? "bg-[#fff1ec] text-[#dc431e]" : "text-[#585b68]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

