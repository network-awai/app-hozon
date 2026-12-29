// Who can open a file, folder or shared drive: change the role, stop sharing,
// and open the person in the contacts app (renrakusaki) through the host.
import { changePermissionRole, Permission, unshare } from "@app/osdk";
import { useOsdkObjects } from "@osdk/react";
import { isExpired } from "../../osdk/share-term.mts";
import { Empty, consentUnshare, formatDateTime, nowIso, useAction, useOpenInApp } from "../ui/kit";
import { ROLE_LABEL } from "./common";

export function PermissionList({
  where,
  roles,
  empty,
  onRevoked,
}: {
  where: { fileId?: string; folderId?: string; sharedSpaceId?: string };
  roles: readonly string[];
  empty: string;
  onRevoked?: (permissionId: string) => void;
}) {
  const { data } = useOsdkObjects(Permission, { where: { ...where, permissionState: "active" } as never, orderBy: { grantedAt: "asc" } });
  const role = useAction(changePermissionRole);
  const stop = useAction(unshare);
  const openInApp = useOpenInApp();
  const term = (p: { expiresAt?: string }) =>
    where.sharedSpaceId ? "メンバー" : !p.expiresAt ? "期限なし" : isExpired(p, nowIso()) ? "期限切れ" : `${formatDateTime(p.expiresAt)}まで`;
  if (!data) return null;
  if (data.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="row-list" aria-label="共有している相手">
      {data.map((p) => {
        const person = p.granteeKind === "person" ? p.granteePersonId : undefined;
        return (
          <li className="row" key={p.permissionId}>
            <span className="row__icon" aria-hidden="true">{person ? "👤" : "🔗"}</span>
            {person ? (
              <button type="button" className="row__main" aria-label={`${person} を連絡先で開く`} onClick={() => openInApp("renrakusaki", { objectType: "Person", primaryKey: person })}>
                <span className="row__title">{person}</span>
                <span className="row__meta">{term(p)}・連絡先で開く</span>
              </button>
            ) : (
              <span className="row__main">
                <span className="row__title">リンクを知っている人</span>
                <span className="row__meta">{term(p)}</span>
              </span>
            )}
            <span className="row__actions">
              <label className="visually-hidden" htmlFor={`role-${p.permissionId}`}>
                {person ?? "リンク"}の権限
              </label>
              <select id={`role-${p.permissionId}`} value={p.role} onChange={(e) => role.run({ objectToModifyParameter: p.permissionId, role: e.target.value }, "権限を変更しました")}>
                {roles.map((r) => (
                  <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                ))}
              </select>
              <button
                type="button"
                className="small-button"
                onClick={() =>
                  void consentUnshare({ permissionId: p.permissionId }, async () => {
                    const ok = await stop.run({ objectToModifyParameter: p.permissionId, permissionState: "revoked", revokedAt: nowIso() }, "共有をやめました");
                    if (ok) onRevoked?.(p.permissionId);
                    return ok;
                  })
                }
              >
                共有をやめる
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
