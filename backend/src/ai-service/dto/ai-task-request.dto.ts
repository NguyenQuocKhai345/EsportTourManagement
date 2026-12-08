import { Type } from 'class-transformer';
import { IsObject, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class AiTaskRequestDto {
  @IsUUID()
  requestId: string;

  @IsString()
  @Matches(/^AI\d{3}$/)
  taskCode: `AI${string}`;

  @IsString()
  @MaxLength(40)
  contractVersion: string;

  @Type(() => Object)
  @IsObject()
  input: Record<string, unknown>;
}
