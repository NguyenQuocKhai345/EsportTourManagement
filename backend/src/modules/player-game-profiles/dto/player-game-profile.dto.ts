import { Type } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePlayerGameProfileDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  gameId: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  currentRankId?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  rankPoints?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  rankSeason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  gameAccountName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  gameAccountId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  yearsPlaying?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  matchesPlayed?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  winRate?: number;
}

export class UpdatePlayerGameProfileDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  currentRankId?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  rankPoints?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  rankSeason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  gameAccountName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  gameAccountId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  yearsPlaying?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  matchesPlayed?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  winRate?: number;
}
