import { useCallback, useEffect, useState } from 'react';

/** 大约每 15 秒重读一次。页面不可见时不读。签名成功后调用返回的函数立刻重读。 */
export function useReloadClock(): [number, () => void] {
  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick((value) => value + 1), []);
  useEffect(() => {
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        if (document.visibilityState !== 'hidden') setTick((value) => value + 1);
        arm();
      }, 15_000);
    };
    arm();
    const onVis = () => { if (document.visibilityState === 'visible') setTick((value) => value + 1); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return [tick, bump];
}
