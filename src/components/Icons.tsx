interface IconProps {
  size?: number;
  strokeWidth?: number;
}

const base = (size: number, strokeWidth: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

export function IconDoc({ size = 16, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M6 3.5h7l5 5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" />
      <path d="M13 3.5v5h5" />
      <path d="M8.5 13h7M8.5 16.5h4.5" />
    </svg>
  );
}

export function IconPlus({ size = 14, strokeWidth = 1.8 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function IconClose({ size = 14, strokeWidth = 1.8 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function IconArrow({ size = 14, strokeWidth = 1.8 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M5 12h13M12 5l7 7-7 7" />
    </svg>
  );
}

export function IconSliders({ size = 15, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}

export function IconCheck({ size = 13, strokeWidth = 2 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M4 12.5l5 5L20 6.5" />
    </svg>
  );
}

export function IconTrash({ size = 13, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" />
    </svg>
  );
}

export function IconChart({ size = 15, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M4 20V4M4 20h16" />
      <path d="M8 16v-5M12.5 16V7M17 16v-8" />
    </svg>
  );
}

export function IconSum({ size = 14, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M5 5h13M5 5l6 7-6 7h13" />
    </svg>
  );
}

export function IconSpark({ size = 13, strokeWidth = 1.6 }: IconProps) {
  return (
    <svg {...base(size, strokeWidth)}>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.5 6.5l2.5 2.5M15 15l2.5 2.5M17.5 6.5L15 9M9 15l-2.5 2.5" />
    </svg>
  );
}
