import { Dialog } from '../ui'

interface Props {
  open: boolean
  onClose: () => void
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl'

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: '재생',
    rows: [
      ['Space', '재생 / 일시정지'],
      ['← / →', '커서 1초 이동 (Shift: 5초)'],
      ['Home / End', '처음 / 끝으로'],
      ['L', '구간 반복 켜기/끄기'],
    ],
  },
  {
    title: '편집',
    rows: [
      [`${MOD} Z`, '실행 취소'],
      [`⇧ ${MOD} Z`, '다시 실행'],
      [`${MOD} E`, '커서 위치에서 분할'],
      [`${MOD} A`, '전체 구간 선택'],
      [`${MOD} C / ${MOD} X / ${MOD} V`, '복사 / 잘라내기 / 붙여넣기'],
      ['Delete', '선택 구간·클립·자막 삭제'],
    ],
  },
  {
    title: '타임라인',
    rows: [
      ['S', '스냅 켜기/끄기'],
      ['Shift+클릭', '클립 여러 개 선택'],
      [`${MOD}+휠`, '마우스 위치 중심 줌'],
      ['휠', '좌우 이동'],
      ['Esc', '선택 해제'],
      ['?', '이 도움말'],
    ],
  },
]

/** 단축키 도움말 — 타임라인 미니바의 ⌨ 버튼 또는 ? 키로 연다. */
export function ShortcutsDialog({ open, onClose }: Props) {
  return (
    <Dialog open={open} onClose={onClose} title="단축키">
      <div className="shortcuts-grid">
        {GROUPS.map((g) => (
          <div key={g.title} className="shortcuts-group">
            <h3 className="inspector-title">{g.title}</h3>
            {g.rows.map(([keys, desc]) => (
              <div key={keys} className="shortcuts-row">
                <span className="shortcuts-desc">{desc}</span>
                <span className="shortcuts-keys">
                  {keys.split(' / ').map((k, i) => (
                    <span key={k}>
                      {i > 0 && <span className="shortcuts-sep"> / </span>}
                      <kbd>{k}</kbd>
                    </span>
                  ))}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  )
}
