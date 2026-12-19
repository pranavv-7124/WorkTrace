import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { OrganizationsService } from './organizations.service.js';
import { CreateInvitationDto, CreateOrganizationDto, InvitationListQuery, UpdateMemberDto, UpdateOrganizationDto } from './dto/organization.dto.js';
import { CurrentOrg, CurrentUser, Public, RequireOrgRole, type AuthUser, type OrgContext } from '../common/security/decorators.js';

@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  /** A signed-in founder can open another company workspace; they become its admin. */
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrganizationDto) {
    return { data: await this.orgs.create(user.id, dto) };
  }

  @Get()
  async mine(@CurrentUser() user: AuthUser) {
    return { data: await this.orgs.listForUser(user.id) };
  }

  @Get(':orgId') @RequireOrgRole('VIEWER')
  async get(@Param('orgId') orgId: string, @CurrentOrg() org: OrgContext) {
    return { data: { ...(await this.orgs.get(orgId)), myRole: org.role, myPermissions: org.permissions ?? [] } };
  }

  @Patch(':orgId') @RequireOrgRole('ORG_ADMIN')
  async update(@Param('orgId') orgId: string, @CurrentUser() user: AuthUser, @Body() dto: UpdateOrganizationDto) {
    return { data: await this.orgs.update(orgId, user.id, dto) };
  }

  // ----- People -----

  @Get(':orgId/members') @RequireOrgRole('VIEWER')
  async members(@Param('orgId') orgId: string) {
    return { data: await this.orgs.members(orgId) };
  }

  @Patch(':orgId/members/:memberId') @RequireOrgRole('ORG_ADMIN')
  async updateMember(@Param('orgId') orgId: string, @Param('memberId', ParseUUIDPipe) memberId: string, @CurrentUser() user: AuthUser, @Body() dto: UpdateMemberDto) {
    return { data: await this.orgs.updateMember(orgId, user.id, memberId, dto) };
  }

  @Post(':orgId/members/:memberId/deactivate') @RequireOrgRole('ORG_ADMIN') @HttpCode(200)
  async deactivate(@Param('orgId') orgId: string, @Param('memberId', ParseUUIDPipe) memberId: string, @CurrentUser() user: AuthUser) {
    return { data: await this.orgs.setStatus(orgId, user.id, memberId, 'DEACTIVATED') };
  }

  @Post(':orgId/members/:memberId/reactivate') @RequireOrgRole('ORG_ADMIN') @HttpCode(200)
  async reactivate(@Param('orgId') orgId: string, @Param('memberId', ParseUUIDPipe) memberId: string, @CurrentUser() user: AuthUser) {
    return { data: await this.orgs.setStatus(orgId, user.id, memberId, 'ACTIVE') };
  }

  @Delete(':orgId/members/:memberId') @RequireOrgRole('ORG_ADMIN') @HttpCode(204)
  async remove(@Param('orgId') orgId: string, @Param('memberId', ParseUUIDPipe) memberId: string, @CurrentUser() user: AuthUser) {
    await this.orgs.removeMember(orgId, user.id, memberId);
  }

  // ----- Invitations: admins, and managers an admin allowed to invite employees -----

  @Get(':orgId/invitations') @RequireOrgRole('TEAM_LEAD')
  async invitations(@Param('orgId') orgId: string, @Query() q: InvitationListQuery) {
    return { data: await this.orgs.listInvitations(orgId, q) };
  }

  @Post(':orgId/invitations') @RequireOrgRole('TEAM_LEAD')
  async invite(@Param('orgId') orgId: string, @CurrentUser() user: AuthUser, @Body() dto: CreateInvitationDto) {
    return { data: await this.orgs.invite(orgId, user.id, dto) };
  }

  @Post(':orgId/invitations/:invitationId/resend') @RequireOrgRole('TEAM_LEAD') @HttpCode(200)
  async resend(@Param('orgId') orgId: string, @Param('invitationId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return { data: await this.orgs.resendInvitation(orgId, user.id, id) };
  }

  @Delete(':orgId/invitations/:invitationId') @RequireOrgRole('TEAM_LEAD') @HttpCode(204)
  async revoke(@Param('orgId') orgId: string, @Param('invitationId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    await this.orgs.revokeInvitation(orgId, user.id, id);
  }
}

@Controller('invitations')
export class InvitationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Public() @Get(':token')
  async preview(@Param('token') token: string) {
    return { data: await this.orgs.previewInvitation(token) };
  }

  /** For people who already have a WorkTrace account. New people activate through POST /auth/activate. */
  @Post(':token/accept') @HttpCode(200)
  async accept(@Param('token') token: string, @CurrentUser() user: AuthUser) {
    return { data: await this.orgs.acceptInvitation(token, user) };
  }
}
