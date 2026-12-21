// src/components/layout/BottomNav.tsx
import React from "react";
import { BookOpen, Award, Flame, Settings, Dumbbell } from "lucide-react";
import { useHapticsAndSfx } from "../../hooks/useHapticsAndSfx";

export type NavTab = "units" | "mastery" | "practice" | "profile" | "settings";

export interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
}) => {
  const { playSfx } = useHapticsAndSfx();

  const handleTabClick = (tab: NavTab) => {
    playSfx("snap-click");
    onSelectTab(tab);
  };

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    {
      id: "units",
      label: "یادگیری",
      icon: <BookOpen className="w-5 h-5" />,
    },
    {
      id: "practice",
      label: "تمرین",
      icon: <Dumbbell className="w-5 h-5" />,
    },
    {
      id: "mastery",
      label: "تسلط",
      icon: <Award className="w-5 h-5" />,
    },
    {
      id: "profile",
      label: "چله",
      icon: <Flame className="w-5 h-5" />,
    },
    {
      id: "settings",
      label: "تنظیمات",
      icon: <Settings className="w-5 h-5" />,
    },
  ];

  return (
    <nav
      aria-label="منوی ناوبری اصلی"
      className="fixed bottom-0 left-0 right-0 z-40 bg-termeh-card/90 dark:bg-lapis-card/90 backdrop-blur-xl border-t border-termeh-border/80 dark:border-lapis-border/70 shadow-[0_-4px_20px_rgba(0,0,0,0.04)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.25)] px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] transition-colors"
    >
      <div className="max-w-lg mx-auto flex items-center justify-around gap-1">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleTabClick(item.id)}
              aria-current={isActive ? "page" : undefined}
              className={`flex-1 min-w-0 py-1.5 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-all duration-200 active:scale-95 ${
                isActive
                  ? "text-brand-primaryDark dark:text-brand-primary font-extrabold"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <div
                className={`px-3 py-1 rounded-full transition-colors ${
                  isActive ? "bg-brand-primary/15" : "bg-transparent"
                }`}
              >
                {item.icon}
              </div>
              <span className="text-[11px] leading-tight tracking-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
