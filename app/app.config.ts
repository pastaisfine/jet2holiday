export default defineAppConfig({
  ui: {
    colors: {
      primary: "pine",
      neutral: "stone",
      warning: "amber",
      success: "emerald",
      error: "red",
    },
    button: {
      slots: {
        base: "rounded-full font-semibold tracking-tight transition-transform active:scale-[0.97] cursor-pointer",
      },
      defaultVariants: {
        color: "primary",
        size: "md",
      },
    },
    card: {
      slots: {
        root: "rounded-[20px] bg-[var(--surface)] ring-1 ring-[var(--border)] shadow-[var(--shadow)]",
      },
    },
    badge: {
      slots: {
        base: "rounded-full font-medium",
      },
    },
    input: {
      slots: {
        base: "rounded-[12px] bg-[var(--surface)] text-[var(--fg)] ring-1 ring-[var(--border)]",
      },
    },
    modal: {
      slots: {
        content: "rounded-[24px] bg-[var(--surface)] ring-1 ring-[var(--border)]",
      },
    },
    drawer: {
      slots: {
        content: "rounded-t-[28px] bg-[var(--surface)] ring-1 ring-[var(--border)]",
      },
    },
  },
});
