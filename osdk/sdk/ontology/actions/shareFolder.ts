import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace shareFolder {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    actor: {
      displayName: 'Actor';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    consentReceiptId: {
      displayName: 'ConsentReceiptId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    consentScope: {
      displayName: 'ConsentScope';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    containsPersonalData: {
      displayName: 'ContainsPersonalData';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    expiresAt: {
      displayName: 'ExpiresAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    folderId: {
      displayName: 'FolderId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    grantedAt: {
      displayName: 'GrantedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    granteeKind: {
      displayName: 'GranteeKind';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    granteePersonId: {
      displayName: 'GranteePersonId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    permissionId: {
      displayName: 'PermissionId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    role: {
      displayName: 'Role';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Gives a renrakusaki Person, or anyone with the link, access to an active folder until a date, at most a year away. Requires a consent receipt (KOTOBA-164).
   */
  export interface Params {
    readonly actor?: ActionParam.PrimitiveType<'string'> | null;

    readonly consentReceiptId?: ActionParam.PrimitiveType<'string'> | null;

    readonly consentScope?: ActionParam.PrimitiveType<'string'> | null;

    readonly containsPersonalData: ActionParam.PrimitiveType<'boolean'>;

    readonly expiresAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly folderId: ActionParam.PrimitiveType<'string'>;

    readonly grantedAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly granteeKind: ActionParam.PrimitiveType<'string'>;

    readonly granteePersonId?: ActionParam.PrimitiveType<'string'> | null;

    readonly permissionId: ActionParam.PrimitiveType<'string'>;

    readonly role: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Gives a renrakusaki Person, or anyone with the link, access to an active folder until a date, at most a year away. Requires a consent receipt (KOTOBA-164).
     */
    applyAction<OP extends ApplyActionOptions>(
      args: shareFolder.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<shareFolder.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Gives a renrakusaki Person, or anyone with the link, access to an active folder until a date, at most a year away. Requires a consent receipt (KOTOBA-164).
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [actor]
 * @param {ActionParam.PrimitiveType<"string">} [consentReceiptId]
 * @param {ActionParam.PrimitiveType<"string">} [consentScope]
 * @param {ActionParam.PrimitiveType<"boolean">} containsPersonalData
 * @param {ActionParam.PrimitiveType<"timestamp">} expiresAt
 * @param {ActionParam.PrimitiveType<"string">} folderId
 * @param {ActionParam.PrimitiveType<"timestamp">} grantedAt
 * @param {ActionParam.PrimitiveType<"string">} granteeKind
 * @param {ActionParam.PrimitiveType<"string">} [granteePersonId]
 * @param {ActionParam.PrimitiveType<"string">} permissionId
 * @param {ActionParam.PrimitiveType<"string">} role
 */
export interface shareFolder extends ActionDefinition<shareFolder.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'shareFolder';
    description: 'Gives a renrakusaki Person, or anyone with the link, access to an active folder until a date, at most a year away. Requires a consent receipt (KOTOBA-164).';
    displayName: 'Share Folder';
    modifiedEntities: {
      Permission: {
        created: true;
        modified: false;
      };
    };
    parameters: shareFolder.ParamsDefinition;
    rid: 'ri.action.share-folder';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'share-folder';

    signatures: shareFolder.Signatures;
  };
  apiName: 'shareFolder';
  type: 'action';
  unsanitizedApiName: 'share-folder';
  osdkMetadata: typeof $osdkMetadata;
}

export const shareFolder: shareFolder = {
  apiName: 'shareFolder',
  type: 'action',
  unsanitizedApiName: 'share-folder',
  osdkMetadata: $osdkMetadata,
};
