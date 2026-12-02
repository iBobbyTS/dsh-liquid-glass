import React, {useEffect, useState} from 'react';
import {packageName, repackHeader, repackPath, type RepackState} from './repack-contract';

type DetailProps = {subject: {kind: 'bundle' | 'row'; pkg: {name: string}} | {kind: 'item'}};

async function request(method: 'GET' | 'POST', action = '1'): Promise<RepackState> {
  const response = await fetch(repackPath, {method, headers: {[repackHeader]: action}});
  if (!response.ok) throw Error('无法连接桌面重打包服务。');
  const state: unknown = await response.json();
  if (state && typeof state === 'object' && 'phase' in state) {
    if (state.phase === 'building') return {phase: 'building'};
    if (state.phase === 'prepared' && 'app' in state && typeof state.app === 'string') {
      const detail = 'message' in state && typeof state.message === 'string' ? {message: state.message} : {};
      return {phase: 'prepared', app: state.app, ...detail};
    }
    if (state.phase === 'idle' && 'app' in state && typeof state.app === 'string') return {phase: state.phase, app: state.app};
    if ((state.phase === 'failed' || state.phase === 'unavailable') && 'message' in state && typeof state.message === 'string') {
      return {phase: state.phase, message: state.message};
    }
  }
  throw Error('桌面重打包服务返回了无法识别的状态。');
}

function RepackControls() {
  const [state, setState] = useState<RepackState>();
  const phase = state?.phase;
  useEffect(() => {
    if (phase !== undefined && phase !== 'building') return;
    let mounted = true;
    const timer = window.setTimeout(() => {
      void request('GET').then(
        next => { if (mounted) setState(next); },
        () => { if (mounted) setState({phase: 'unavailable', message: '当前桌面 App 无法提供重打包。'}); },
      );
    }, phase === 'building' ? 1500 : 0);
    return () => { mounted = false; window.clearTimeout(timer); };
  }, [state]);

  if (!state) return null;
  if (state.phase === 'prepared') {
    return <>
      <span role="status" title={state.app}>打包完成。请按 ⌘Q 退出，再用临时目录中的 App 替换原版。</span>
      <button type="button" onClick={() => {
        void request('POST', 'open').then(setState, () => {
          setState({...state, message: '未能打开临时目录，请重试。'});
        });
      }}>重新打开临时目录</button>
      {state.message && <span role="alert">{state.message}</span>}
    </>;
  }
  if (state.phase === 'building') return <span role="status">正在准备 Liquid Glass…</span>;
  if (state.phase === 'unavailable') return <span role="status">{state.message}</span>;
  return <>
    <button type="button" onClick={() => {
      setState({phase: 'building'});
      void request('POST').then(setState, error => {
        setState({phase: 'failed', message: error instanceof Error ? error.message : String(error)});
      });
    }}>重打包</button>
    {state.phase === 'failed' && <span role="alert">{state.message}</span>}
  </>;
}

export function RepackAction({subject}: DetailProps) {
  if (subject.kind !== 'bundle' || subject.pkg.name !== packageName ||
      window.location.protocol !== 'dsh-app:' || window.location.hostname !== 'app' || 'dshGlassPilot' in window) return null;
  return <RepackControls/>;
}
