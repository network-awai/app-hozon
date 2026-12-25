import { useEffect } from "react";
import { bind_native } from "@awai/ui/react";
import { Card, Heading, Status } from "@awai/ui/react";
import type { RootProps } from "./osdk/startApp";
import { App as DriveApp } from "./App";

export type ScreenState = "loading" | "empty" | "denied" | "error" | "stale" | "unknown";

export interface DriveScreenProps extends RootProps {
  readonly forcedState?: ScreenState;
}

export const STATE_COPY: Record<ScreenState, { title: string; detail: string }> = {
  loading: { title: "ファイルを読み込んでいます。", detail: "読み込みが終わるまで、件数や内容は表示しません。" },
  empty: { title: "ファイルはまだありません。", detail: "最初のファイルを追加すると、ここに表示されます。" },
  denied: { title: "ファイルを表示できません。", detail: "この端末では、ドライブを見る許可がありません。" },
  error: { title: "ファイルを読み込めませんでした。", detail: "通信をやり直してください。" },
  stale: { title: "ファイルが古い可能性があります。", detail: "読み込み済みの内容は残していますが、最新とは確認できません。" },
  unknown: { title: "ファイルの状態を確認できません。", detail: "値が未確認のため、件数や内容を表示しません。" },
};

export function DriveScreen(props: DriveScreenProps) {
  // Only for buttons without a class, see startApp.
  useEffect(() => bind_native(document.documentElement, { buttons: "button:not([class])" }), []);
  if (props.forcedState) return <DriveStateView state={props.forcedState} />;
  return <DriveApp engine={props.engine} initialOpen={props.initialOpen} initialOpenError={props.initialOpenError} />;
}

export function DriveStateView({ state }: { state: ScreenState }) {
  const copy = STATE_COPY[state];
  return (
    <main className="awai-ui awai-native-host drive-state" data-state={state}>
      <Card>
        <Heading level={1}>Awai Drive</Heading>
        <Status>{state}</Status>
        <Heading level={2}>{copy.title}</Heading>
        <p>{copy.detail}</p>
        {state === "error" ? <button type="button" className="awai-button awai-button--primary" onClick={() => window.location.reload()}>再読み込み</button> : null}
      </Card>
    </main>
  );
}
