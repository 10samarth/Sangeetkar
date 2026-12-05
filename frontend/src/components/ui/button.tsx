import type { ComponentProps } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'
import { clsx } from 'clsx'

const buttonVariants = cva('button inline-flex items-center justify-center gap-2 whitespace-nowrap', {
  variants: {
    variant: { primary: 'button-primary', secondary: 'button-secondary', ghost: 'button-ghost', danger: 'button-danger' },
    size: { default: 'button-default', icon: 'button-icon', small: 'button-small' },
  },
  defaultVariants: { variant: 'secondary', size: 'default' },
})

export function Button({ className, variant, size, asChild, ...props }:
  ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : 'button'
  return <Component className={twMerge(clsx(buttonVariants({ variant, size }), className))} {...props} />
}
