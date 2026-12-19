import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { INDUSTRIES, SIZE_BANDS } from '../../organizations/dto/organization.dto.js';

export const PORTALS = ['admin', 'manager', 'employee'] as const;
export type Portal = (typeof PORTALS)[number];

/** Shared password rule, also used on invitation activation and password change. */
export const PasswordRule = () => (target: object, key: string) => {
  IsString()(target, key);
  Length(10, 128, { message: 'Use at least 10 characters.' })(target, key);
  Matches(/[A-Za-z]/, { message: 'Include at least one letter.' })(target, key);
  Matches(/[0-9\W_]/, { message: 'Include at least one number or symbol.' })(target, key);
};

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class RegisterDto {
  @Transform(lower) @IsEmail({}, { message: 'Enter a valid email address.' }) @MaxLength(254)
  email!: string;

  @IsString() @Length(10, 128, { message: 'Use at least 10 characters.' })
  @Matches(/[A-Za-z]/, { message: 'Include at least one letter.' })
  @Matches(/[0-9\W_]/, { message: 'Include at least one number or symbol.' })
  password!: string;

  @Transform(trim) @IsString() @Length(2, 120, { message: 'Enter your name (2 to 120 characters).' })
  displayName!: string;

  // Public registration creates a company workspace; the founder becomes its organization admin.
  @Transform(trim) @IsString() @Length(2, 160, { message: 'Enter the company name (2 to 160 characters).' })
  companyName!: string;

  @IsOptional() @IsIn(INDUSTRIES, { message: 'Choose an industry from the list.' })
  industry?: string;

  @IsOptional() @IsIn(SIZE_BANDS, { message: 'Choose a size from the list.' })
  sizeBand?: string;
}

export class LoginDto {
  @Transform(lower) @IsEmail({}, { message: 'Enter a valid email address.' })
  email!: string;

  @IsString() @Length(1, 128, { message: 'Enter your password.' })
  password!: string;

  @IsOptional() @IsIn(PORTALS)
  portal?: Portal;
}

export class ChangePasswordDto {
  @IsString() @Length(1, 128, { message: 'Enter your current password.' })
  currentPassword!: string;

  @PasswordRule()
  newPassword!: string;
}

export class ForgotPasswordDto {
  @Transform(lower) @IsEmail({}, { message: 'Enter a valid email address.' })
  email!: string;
}

export class ResetPasswordDto {
  @IsString() @Length(20, 200)
  token!: string;

  @IsString() @Length(10, 128, { message: 'Use at least 10 characters.' })
  @Matches(/[A-Za-z]/, { message: 'Include at least one letter.' })
  @Matches(/[0-9\W_]/, { message: 'Include at least one number or symbol.' })
  password!: string;
}
