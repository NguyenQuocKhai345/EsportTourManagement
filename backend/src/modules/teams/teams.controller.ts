import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../../auth/decorator/public';
import { Roles } from '../../auth/decorator/roles';
import { Role } from '../../generated/prisma/enums';
import { CandidateRankingListQueryDto } from './dto/candidate-ranking.dto';
import {
  AddTeamMemberDto,
  ChangeTeamCaptainDto,
  CreateTeamDto,
  SubmitTeamJoinRequestDto,
  TeamJoinRequestListQueryDto,
  TeamListQueryDto,
  UpdateTeamDto,
} from './dto/team.dto';
import { TeamsService } from './teams.service';
import { TeamCandidateRankingService } from './team-candidate-ranking.service';

@ApiTags('Teams')
@Controller({ path: 'categories/:categoryId/teams', version: '1' })
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Post()
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  create(
    @Param('categoryId', ParseIntPipe) categoryId: number,
    @Req() req: any,
    @Body() body: CreateTeamDto,
  ) {
    return this.teams.create(categoryId, req.user, body);
  }

  @Get()
  @Public()
  list(
    @Param('categoryId', ParseIntPipe) categoryId: number,
    @Query() query: TeamListQueryDto,
    @Req() req: any,
  ) {
    return this.teams.list(categoryId, query, req.user);
  }
}

@ApiTags('Teams')
@Controller({ path: 'teams', version: '1' })
export class TeamDetailsController {
  constructor(
    private readonly teams: TeamsService,
    private readonly candidateRanking: TeamCandidateRankingService,
  ) {}

  @Get(':id')
  @Public()
  get(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.teams.getById(id, req.user);
  }

  @Patch(':id')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Body() body: UpdateTeamDto,
  ) {
    return this.teams.update(id, req.user, body);
  }

  @Post(':id/members')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  addMember(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Body() body: AddTeamMemberDto,
  ) {
    return this.teams.addMember(id, req.user, body);
  }

  @Delete(':id/members/:phone')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  removeMember(
    @Param('id', ParseIntPipe) id: number,
    @Param('phone') phone: string,
    @Req() req: any,
  ) {
    return this.teams.removeMember(id, req.user, phone);
  }

  @Patch(':id/captain')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  changeCaptain(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Body() body: ChangeTeamCaptainDto,
  ) {
    return this.teams.changeCaptain(id, req.user, body);
  }

  @Post(':id/join-requests')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  submitJoinRequest(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Body() body: SubmitTeamJoinRequestDto,
  ) {
    return this.teams.submitJoinRequest(id, req.user, body);
  }

  @Get(':id/join-requests')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  listJoinRequests(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Query() query: TeamJoinRequestListQueryDto,
  ) {
    return this.teams.listJoinRequests(id, req.user, query);
  }

  @Post(':id/join-requests/:requestId/accept')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  acceptJoinRequest(
    @Param('id', ParseIntPipe) id: number,
    @Param('requestId', ParseIntPipe) requestId: number,
    @Req() req: any,
  ) {
    return this.teams.acceptJoinRequest(id, requestId, req.user);
  }

  @Post(':id/join-requests/:requestId/reject')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  rejectJoinRequest(
    @Param('id', ParseIntPipe) id: number,
    @Param('requestId', ParseIntPipe) requestId: number,
    @Req() req: any,
  ) {
    return this.teams.rejectJoinRequest(id, requestId, req.user);
  }

  @Post(':id/candidate-rankings')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  rankPendingCandidates(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
  ) {
    return this.candidateRanking.rankPendingCandidates(id, req.user);
  }

  @Get(':id/candidate-rankings')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  listCandidateRankings(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
    @Query() query: CandidateRankingListQueryDto,
  ) {
    return this.candidateRanking.listRankingRuns(id, req.user, query);
  }

  @Get(':id/candidate-rankings/:runId')
  @ApiBearerAuth('accessToken')
  @Roles(Role.PLAYER)
  getCandidateRankingRun(
    @Param('id', ParseIntPipe) id: number,
    @Param('runId', ParseIntPipe) runId: number,
    @Req() req: any,
  ) {
    return this.candidateRanking.getRankingRunById(id, runId, req.user);
  }
}
