import { forwardRef, type ButtonHTMLAttributes } from 'react'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger'
  /** 켜짐/꺼짐 상태를 갖는 버튼(루프, 스냅 등)의 켜짐 표시 */
  toggled?: boolean
}

/** 기존 .btn CSS를 그대로 쓰는 얇은 래퍼. 새 화면은 이 컴포넌트를 사용한다. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', toggled, className, ...rest },
  ref,
) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, toggled && 'btn-toggled', className]
    .filter(Boolean)
    .join(' ')
  return <button ref={ref} className={cls} {...rest} />
})
