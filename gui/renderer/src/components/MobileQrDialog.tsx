import { useEffect, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'

import type { QrPayloadResult } from '../types/daemon'
import styles from './MobileQrDialog.module.css'

/**
 * 모바일 연결 QR 모달 (SystemDesign 단계 2 §4.1).
 *
 * **QR은 로컬 화면에만 존재한다** — 서버로 보내지도, 파일로 저장하지도 않는다(§4.2 방어표).
 * payload는 열 때마다 main에서 새로 받는다: 캐시하면 사용자가 설정을 고친 뒤에도 옛 anon 키가
 * 화면에 남는다.
 *
 * **QR만으로는 로그인이 되지 않는다.** 사용자가 자기 Supabase 대시보드에서 해야 할 일이 3건
 * 있고, 하나라도 빠지면 증상이 제각각이라 원인 추적이 어렵다(§4.4). QR을 띄우는 시점이 정확히
 * 그 설정이 필요한 시점이므로 **같은 모달에 체크리스트로 둔다** — 별도 화면을 만들지 않는다.
 */
export default function MobileQrDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<QrPayloadResult | null>(null)
  const [ipcError, setIpcError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const res = await window.qr.payload()
        if (!alive) return
        if (res != null && typeof res === 'object' && 'error' in res) {
          setIpcError(String((res as { error: unknown }).error))
        } else {
          setState(res as QrPayloadResult)
        }
      } catch (e) {
        if (alive) setIpcError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      alive = false
    }
  }, [])

  // Esc로 닫는다. 모달을 닫는 경로가 버튼 하나뿐이면 화면에 anon 키 QR이 떠 있는 시간이
  // 필요 이상으로 길어진다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const payload = state?.ok ? state.payload : null

  // ★ **흑백 고정이다.** 테마를 따라 반전시키면(다크에서 흰 셀·검은 배경) 스캐너가 인식하지
  //   못하는 기기가 있다. QR 상자만 항상 흰 바탕을 깔고, 주변 UI는 테마를 따른다.
  const qrDataUrl = useMemo(() => {
    if (payload == null) return null
    try {
      // typeNumber 0 = 데이터 길이에 맞춰 자동. anon 키(JWT)가 길어 4~6이 잡힌다.
      // 오류 정정 'M'은 화면 스캔에 충분하다 — 'H'로 올리면 셀이 촘촘해져 오히려 인식이 나빠진다.
      const qr = qrcode(0, 'M')
      qr.addData(payload)
      qr.make()
      return qr.createDataURL(5, 2)
    } catch {
      // 데이터가 QR 용량을 넘으면 여기로 온다(anon 키가 비정상적으로 길 때).
      return null
    }
  }, [payload])

  return (
    <div className={styles.overlay} role="presentation" onClick={onClose}>
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="모바일 연결 QR"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.head}>
          <h2 className={styles.title}>모바일 연결</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>

        {/* 스크롤은 이 안에서만 일어난다 — 제목과 닫기 버튼은 늘 보이는 자리에 남는다. */}
        <div className={styles.body}>
        {ipcError && <p className={styles.error}>QR을 만들지 못했습니다 — {ipcError}</p>}

        {!ipcError && state == null && <p className={styles.muted}>QR을 만드는 중…</p>}

        {state != null && !state.ok && (
          <div className={styles.blocked}>
            <p>{state.reason}</p>
            {state.missing.length > 0 && (
              <p className={styles.missing}>비어 있는 항목: {state.missing.join(' · ')}</p>
            )}
          </div>
        )}

        {state?.ok && (
          <>
            {qrDataUrl != null ? (
              <div className={styles.qrBox}>
                <img className={styles.qr} src={qrDataUrl} alt="모바일 연결 QR 코드" />
              </div>
            ) : (
              <p className={styles.error}>
                QR 이미지를 만들지 못했습니다. 아래 주소를 모바일에서 직접 열어도 됩니다.
              </p>
            )}

            <p className={styles.muted}>이 QR은 아래 정보를 담고 있습니다.</p>
            <ul className={styles.contents}>
              <li>Supabase URL</li>
              <li>anon(공개) 키</li>
              <li>웹 앱 주소</li>
            </ul>

            {/* §4.2 — 기술적 강제가 아니라 안내라는 사실 자체를 문구에 담는다. */}
            <div className={styles.warn}>
              <strong>화면을 다른 사람이 보고 있지 않은지 확인하세요.</strong> 스크린샷으로 남기거나
              타인에게 공유하지 마세요. RLS가 데이터를 지키지만, <strong>로그인 화면까지는 누구나
              도달할 수 있습니다.</strong>
            </div>

            <Checklist redirectUrl={state.redirectUrl} />
          </>
        )}
        </div>
      </div>
    </div>
  )
}

/**
 * Supabase 대시보드에서 해야 하는 3건 (§4.1 표).
 *
 * ★ **3번은 편의 안내가 아니라 §4.2 방어의 서버측 본체다.** 신규 가입이 켜져 있으면 QR을 본
 *   제3자가 자기 이메일로 가입해 정당한 authenticated 세션을 얻고, RLS 정책은 authenticated면
 *   전부 허용한다. 시각적으로 구분한다.
 */
function Checklist({ redirectUrl }: { redirectUrl: string }) {
  return (
    <section className={styles.checklist}>
      <h3 className={styles.checklistTitle}>Supabase 대시보드에서 3건을 먼저 확인하세요</h3>
      <p className={styles.muted}>
        QR만으로는 로그인이 되지 않습니다. 하나라도 빠지면 증상이 제각각이라 원인을 찾기 어렵습니다.
      </p>

      <ol className={styles.steps}>
        <li>
          <div className={styles.stepWhere}>Authentication → URL Configuration → Redirect URLs</div>
          <div>
            아래 주소를 <strong>끝 슬래시까지 그대로</strong> 등록하세요.
          </div>
          <CopyRow value={redirectUrl} />
          <div className={styles.stepMiss}>빠뜨리면: 매직링크를 눌렀을 때 Supabase 오류 페이지</div>
        </li>

        <li>
          <div className={styles.stepWhere}>Authentication → Users</div>
          <div>
            본인 이메일을 추가하세요(Auto Confirm 포함). <strong>이 앱은 계정을 만들지 않습니다.</strong>
          </div>
          <div className={styles.stepMiss}>
            빠뜨리면: “Signups not allowed for otp” — 로그인 자체가 불가
          </div>
        </li>

        <li className={styles.stepDanger}>
          <div className={styles.stepWhere}>Authentication → Sign In / Providers → Email</div>
          <div>
            <strong>신규 가입(Sign Ups)을 끄세요.</strong> 이 항목이 실제 방어선입니다 — 앱이 보내는
            요청 플래그는 이 화면만 막고, 프로젝트 설정을 끄지 않으면 anon 키로 auth API를 직접
            부를 수 있습니다.
          </div>
          <div className={styles.stepMiss}>
            빠뜨리면: QR을 본 사람이 자기 이메일로 가입해 포지션·주문·손절선을 전부 조회
          </div>
        </li>
      </ol>
    </section>
  )
}

/** 값 표시 + 복사. **값은 항상 보인다** — 복사가 실패해도 사용자가 직접 선택할 수 있어야 한다. */
function CopyRow({ value }: { value: string }) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied('done')
    } catch {
      // file:// 오리진에서 clipboard 권한이 막히는 환경이 있다. 값이 화면에 있으므로
      // 직접 선택하면 된다 — 실패를 숨기지 않고 그렇게 안내한다.
      setCopied('failed')
    }
  }

  return (
    <div className={styles.copyRow}>
      <code className={styles.code}>{value}</code>
      <button type="button" className={styles.copyBtn} onClick={() => void copy()}>
        {copied === 'done' ? '복사됨' : '복사'}
      </button>
      {copied === 'failed' && (
        <span className={styles.copyFail}>복사 실패 — 위 주소를 직접 선택해 복사하세요.</span>
      )}
    </div>
  )
}
