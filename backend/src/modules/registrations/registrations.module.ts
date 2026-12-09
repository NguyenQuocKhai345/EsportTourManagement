import { Module } from '@nestjs/common';
import { AiClientModule } from '../../ai-client/ai-client.module';
import { TournamentsModule } from '../tournaments/tournaments.module';
import { RegistrationAiReviewService } from './registration-ai-review.service';
import { RegistrationsController } from './registrations.controller';
import { RegistrationsService } from './registrations.service';

@Module({
  imports: [TournamentsModule, AiClientModule],
  controllers: [RegistrationsController],
  providers: [RegistrationsService, RegistrationAiReviewService],
  exports: [RegistrationsService, RegistrationAiReviewService],
})
export class RegistrationsModule {}
