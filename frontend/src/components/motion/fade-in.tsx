'use client';

import { motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';

/** Restrained entrance: short fade and 12px rise. Disabled when the user prefers reduced motion. */
export function FadeIn({ delay = 0, ...props }: HTMLMotionProps<'div'> & { delay?: number }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 12 }}
      whileInView={reduce ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] }}
      {...props}
    />
  );
}
