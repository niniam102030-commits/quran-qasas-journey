// src/components/layout/BottomNav.tsx
import React from "react";
import { motion } from "framer-motion";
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
    if (tab !== activeTab) playSfx("snap-click");
    onSelectTab(tab);
  };

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    {
      id: "units",
      label: "یادگیری",
      icon: <BookOpen className="w-[19px] h-[19px]" strokeWidth={2.2} />,
    },
    {
      id: "practice",
      label: "تمرین",
      icon: <Dumbbell className="w-[19px] h-[19px]" strokeWidth={2.2} />,
    },
    {
      id: "mastery",
      label: "تسلط",
      icon: <Award className="w-[19px] h-[19px]" strokeWidth={2.2} />,
    },
    {
      id: "profile",
      label: "چله",
      icon: <Flame className="w-[19px] h-[19px]" strokeWidth={2.2} />,
    },
    {
      id: "settings",
      label: "تنظیمات",
      icon: <Settings className="w-[19px] h-[19px]" strokeWidth={2.2} />,
    },
  ];

  return (
    <nav
      aria-label="منوی ناوبری اصلی"
      className="fixed bottom-0 left-0 right-0 z-40 bg-termeh-card/92 dark:bg-lapis-card/92 backdrop-blur-xl border-t border-termeh-border/80 dark:border-lapis-border/75 shadow-[0_-6px_24px_rgba(23,35,30,0.06)] dark:shadow-[0_-8px_28px_rgba(0,0,0,0.36)] px-2 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] transition-colors"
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
              className={`relative flex-1 min-w-0 min-h-[48px] py-1.5 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-colors duration-200 active:scale-95 cursor-pointer ${
                isActive
                  ? "text-brand-primary dark:text-brand-primary font-extrabold"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <div className="relative px-3.5 py-1 rounded-full flex items-center justify-center">
                {isActive && (
                  <motion.span
                    layoutId="bottom-nav-active-pill"
                    transition={{ type: "spring", stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-brand-primary/14 dark:bg-brand-primary/20"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{item.icon}</span>
              </div>
              <span className="text-[11px] leading-tight tracking-tight whitespace-nowrap relative z-10">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
