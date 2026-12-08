import { IsString, MaxLength, MinLength } from 'class-validator';

export class AiDiagnosticsEchoDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  message: string;
}
