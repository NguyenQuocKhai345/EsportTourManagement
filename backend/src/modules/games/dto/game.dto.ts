import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ParticipationType } from '../../../generated/prisma/enums';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateGameDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @MaxLength(120)
  slug: string;

  @ApiProperty({ enum: ParticipationType })
  @IsEnum(ParticipationType)
  participationType: ParticipationType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateGameDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  slug?: string;

  @ApiPropertyOptional({ enum: ParticipationType })
  @IsOptional()
  @IsEnum(ParticipationType)
  participationType?: ParticipationType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
