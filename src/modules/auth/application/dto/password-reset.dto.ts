import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

/** Body for `POST /auth/forgot-password`. */
export class ForgotPasswordDto {
  @ApiProperty({ example: 'user@timechamp.test' })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

/** Body for `POST /auth/reset-password`. */
export class ResetPasswordDto {
  @ApiProperty({ example: 'user@timechamp.test' })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: '482913', description: 'The 6-digit code from the email' })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  code!: string;

  // The length rule is the use case's (400 WEAK_PASSWORD with a sentence for the person),
  // not the validator's, whose message names the field.
  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  newPassword!: string;
}
