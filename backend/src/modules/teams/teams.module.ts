import { Module } from '@nestjs/common';
import { AiClientModule } from '../../ai-client/ai-client.module';
import { TeamDetailsController, TeamsController } from './teams.controller';
import { TeamCandidateRankingService } from './team-candidate-ranking.service';
import { TeamsService } from './teams.service';

@Module({
  imports: [AiClientModule],
  controllers: [TeamsController, TeamDetailsController],
  providers: [TeamsService, TeamCandidateRankingService],
})
export class TeamsModule {}
