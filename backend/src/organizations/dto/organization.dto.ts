import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { MEMBER_PERMISSIONS, type MemberPermission } from '../../database/schema/index.js';
import { ORG_ROLES, type OrgRole } from '../../common/security/roles.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const INDUSTRIES = ['Software & IT', 'IT services & consulting', 'University & research', 'Financial services', 'Professional services', 'Operations', 'Other'] as const;
export const SIZE_BANDS = ['1-50', '51-200', '201-1000', '1001-5000', '5000+'] as const;

export class CreateOrganizationDto {
  @Transform(trim) @IsString() @Length(2, 160, { message: 'Name must be 2 to 160 characters.' })
  name!: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  @IsOptional() @IsIn(INDUSTRIES, { message: 'Choose an industry from the list.' })
  industry?: string;

  @IsOptional() @IsIn(SIZE_BANDS, { message: 'Choose a size from the list.' })
  sizeBand?: string;
}

export class UpdateOrganizationDto {
  @IsOptional() @Transform(trim) @IsString() @Length(2, 160, { message: 'Name must be 2 to 160 characters.' })
  name?: string;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  description?: string;

  @IsOptional() @IsIn(INDUSTRIES, { message: 'Choose an industry from the list.' })
  industry?: string;

  @IsOptional() @IsIn(SIZE_BANDS, { message: 'Choose a size from the list.' })
  sizeBand?: string;
}

const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' || value === null ? undefined : value);

export class CreateInvitationDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Enter a valid email address.' }) @MaxLength(254)
  email!: string;

  @Transform(trim) @IsString() @Length(2, 120, { message: "Enter the person's name (2 to 120 characters)." })
  displayName!: string;

  @IsIn(ORG_ROLES, { message: 'Choose a role.' })
  role!: OrgRole;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  jobTitle?: string;

  @IsOptional() @Transform(emptyToUndefined) @IsUUID('all', { message: 'Choose a department.' })
  departmentId?: string;

  @IsOptional() @Transform(emptyToUndefined) @IsUUID('all', { message: 'Choose a team.' })
  teamId?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(MEMBER_PERMISSIONS.length) @IsIn(MEMBER_PERMISSIONS, { each: true, message: 'Unknown permission.' })
  permissions?: MemberPermission[];
}

export class UpdateMemberDto {
  @IsOptional() @IsIn(ORG_ROLES, { message: 'Choose a role.' })
  role?: OrgRole;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(120)
  jobTitle?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(MEMBER_PERMISSIONS.length) @IsIn(MEMBER_PERMISSIONS, { each: true, message: 'Unknown permission.' })
  permissions?: MemberPermission[];
}

export class InvitationListQuery {
  @IsOptional() @IsIn(['PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED', 'ALL'])
  status?: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'ALL';
}

export class ActivateInvitationDto {
  @IsString() @Length(10, 128, { message: 'Use at least 10 characters.' })
  @Matches(/[A-Za-z]/, { message: 'Include at least one letter.' })
  @Matches(/[0-9\W_]/, { message: 'Include at least one number or symbol.' })
  password!: string;

  @IsOptional() @Transform(trim) @IsString() @Length(2, 120, { message: 'Enter your name (2 to 120 characters).' })
  displayName?: string;
}
