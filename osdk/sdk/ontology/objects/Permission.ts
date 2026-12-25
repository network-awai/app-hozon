import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { File } from './File.js';
import type { Folder } from './Folder.js';
import type { SharedSpace } from './SharedSpace.js';
import type { Person } from './Person.js';
import type {
  PropertyKeys as $PropertyKeys,
  ObjectTypeDefinition as $ObjectTypeDefinition,
  ObjectMetadata as $ObjectMetadata,
} from '@osdk/client';
import type {
  ObjectSet as $ObjectSet,
  Osdk as $Osdk,
  OsdkObject as $OsdkObject,
  PropertyValueWireToClient as $PropType,
  SingleLinkAccessor as $SingleLinkAccessor,
} from '@osdk/client';

export namespace Permission {
  export type PropertyKeys =
    | 'createdAt'
    | 'egressPermitted'
    | 'executionMode'
    | 'expiresAt'
    | 'fileId'
    | 'folderId'
    | 'governanceStatus'
    | 'grantedAt'
    | 'granteeKind'
    | 'granteePersonId'
    | 'permissionId'
    | 'permissionState'
    | 'revokedAt'
    | 'role'
    | 'sharedSpaceId'
    | 'targetKind'
    | 'updatedAt'
    | 'validationDigest';

  export interface Links {
    readonly file: $SingleLinkAccessor<File>;
    readonly folder: $SingleLinkAccessor<Folder>;
    readonly grantee: $SingleLinkAccessor<Person>;
    readonly sharedSpace: $SingleLinkAccessor<SharedSpace>;
  }

  export interface Props {
    /**
     *   property status: active
     *
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'EgressPermitted'
     */
    readonly egressPermitted: $PropType['boolean'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ExecutionMode'
     */
    readonly executionMode: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ExpiresAt'
     */
    readonly expiresAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'FileId'
     */
    readonly fileId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'FolderId'
     */
    readonly folderId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GovernanceStatus'
     */
    readonly governanceStatus: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GrantedAt'
     */
    readonly grantedAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GranteeKind'
     */
    readonly granteeKind: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GranteePersonId'
     */
    readonly granteePersonId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'PermissionId'
     */
    readonly permissionId: $PropType['string'];
    /**
     *   property status: active
     *
     *   display name: 'PermissionState'
     */
    readonly permissionState: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'RevokedAt'
     */
    readonly revokedAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'Role'
     */
    readonly role: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'SharedSpaceId'
     */
    readonly sharedSpaceId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'TargetKind'
     */
    readonly targetKind: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'UpdatedAt'
     */
    readonly updatedAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ValidationDigest'
     */
    readonly validationDigest: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<Permission, Permission.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof Permission.Props = keyof Permission.Props,
  > = $Osdk.Instance<Permission, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof Permission.Props = keyof Permission.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface Permission extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'Permission';
  primaryKeyApiName: 'permissionId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: Permission.ObjectSet;
    props: Permission.Props;
    linksType: Permission.Links;
    strictProps: Permission.StrictProps;
    requiredProps: 'permissionId';
    apiName: 'Permission';
    description: 'Access to a file, folder or shared space for a renrakusaki Person or anyone with the link. Granting one is an external transmission gated by the KOTOBA-164 consent rule.';
    displayName: 'Permission';
    icon: {
      type: 'blueprint';
      color: '#2D72D2';
      name: 'cube';
    };
    implements: [];
    interfaceMap: {
      'gov.DomainGovernedArtifact': {};
    };
    inverseInterfaceMap: {
      'gov.DomainGovernedArtifact': {};
    };
    links: {
      file: $ObjectMetadata.Link<File, false>;
      folder: $ObjectMetadata.Link<Folder, false>;
      grantee: $ObjectMetadata.Link<Person, false>;
      sharedSpace: $ObjectMetadata.Link<SharedSpace, false>;
    };
    pluralDisplayName: '';
    primaryKeyApiName: 'permissionId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   property status: active
       *
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'EgressPermitted'
       */
      egressPermitted: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ExecutionMode'
       */
      executionMode: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ExpiresAt'
       */
      expiresAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'FileId'
       */
      fileId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'FolderId'
       */
      folderId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GovernanceStatus'
       */
      governanceStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GrantedAt'
       */
      grantedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GranteeKind'
       */
      granteeKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GranteePersonId'
       */
      granteePersonId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'PermissionId'
       */
      permissionId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'PermissionState'
       */
      permissionState: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'RevokedAt'
       */
      revokedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'Role'
       */
      role: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'SharedSpaceId'
       */
      sharedSpaceId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'TargetKind'
       */
      targetKind: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'UpdatedAt'
       */
      updatedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ValidationDigest'
       */
      validationDigest: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.Permission';
    status: 'ACTIVE';
    titleProperty: 'permissionId';
    type: 'object';
    visibility: undefined;
  };
}

export const Permission = {
  type: 'object',
  apiName: 'Permission',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'permissionId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.Permission',
  },
} satisfies Permission & { internalDoNotUseMetadata: { rid: string } } as Permission;
