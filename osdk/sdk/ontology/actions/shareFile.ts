import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace shareFile {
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
    fileId: {
      displayName: 'FileId';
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
   * Gives a renrakusaki Person, or anyone with the link, access to an active file until a date, at most a year away. Requires a consent receipt (KOTOBA-164).
   */
  export interface Params {
    readonly actor?: ActionParam.PrimitiveType<'string'> | null;

    readonly consentReceiptId?: ActionParam.PrimitiveType<'string'> | null;

    readonly consentScope?: ActionParam.PrimitiveType<'string'> | null;

    readonly containsPersonalData: ActionParam.PrimitiveType<'boolean'>;

    readonly expiresAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly fileId: ActionParam.PrimitiveType<'string'>;

    readonly grantedAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly granteeKind: ActionParam.PrimitiveType<'string'>;

    readonly granteePersonId?: ActionParam.PrimitiveType<'string'> | null;

    readonly permissionId: ActionParam.PrimitiveType<'string'>;

    readonly role: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Gives a renrakusaki Person, or anyone with the link, access to an active file until a date, at most a year away. Requires a consent receipt (KOTOBA-164).
     */
    applyAction<OP extends ApplyActionOptions>(
      args: shareFile.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<shareFile.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Gives a renrakusaki Person, or anyone with the link, access to an active file until a date, at most a year away. Requires a consent receipt (KOTOBA-164).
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
 * @param {ActionParam.PrimitiveType<"string">} fileId
 * @param {ActionParam.PrimitiveType<"timestamp">} grantedAt
 * @param {ActionParam.PrimitiveType<"string">} granteeKind
 * @param {ActionParam.PrimitiveType<"string">} [granteePersonId]
 * @param {ActionParam.PrimitiveType<"string">} permissionId
 * @param {ActionParam.PrimitiveType<"string">} role
 */
export interface shareFile extends ActionDefinition<shareFile.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'shareFile';
    description: 'Gives a renrakusaki Person, or anyone with the link, access to an active file until a date, at most a year away. Requires a consent receipt (KOTOBA-164).';
    displayName: 'Share File';
    modifiedEntities: {
      Permission: {
        created: true;
        modified: false;
      };
    };
    parameters: shareFile.ParamsDefinition;
    rid: 'ri.action.share-file';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'share-file';

    signatures: shareFile.Signatures;
  };
  apiName: 'shareFile';
  type: 'action';
  unsanitizedApiName: 'share-file';
  osdkMetadata: typeof $osdkMetadata;
}

export const shareFile: shareFile = {
  apiName: 'shareFile',
  type: 'action',
  unsanitizedApiName: 'share-file',
  osdkMetadata: $osdkMetadata,
};
