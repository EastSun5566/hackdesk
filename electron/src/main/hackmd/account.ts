import type { HackmdCache } from '../../../../src/core/plugin-main-api-proposed';
import type { TeamSummary, UserSummary } from '../../../../src/lib/electron-api';
import { asBoolean, asNullableString, asString, getJsonArray, toMillis } from '../../../../src/lib/json-values';
import { createHackmdRequest, type HackmdRequestSettings } from './request';

type TeamDto = {
  id?: unknown;
  ownerId?: unknown;
  name?: unknown;
  logo?: unknown;
  path?: unknown;
  description?: unknown;
  visibility?: unknown;
  upgraded?: unknown;
  createdAt?: unknown;
};

type UserDto = {
  id?: unknown;
  email?: unknown;
  name?: unknown;
  userPath?: unknown;
  photo?: unknown;
  teams?: unknown;
  upgraded?: unknown;
};

function toVisibility(value: unknown): TeamSummary['visibility'] {
  return value === 'public' || value === 'private' ? value : 'private';
}

export function mapTeam(dto: TeamDto): TeamSummary {
  const id = asString(dto.id, asString(dto.path));
  const path = asString(dto.path, id);

  return {
    id,
    ownerId: asNullableString(dto.ownerId),
    name: asString(dto.name, path || 'Team'),
    logo: asNullableString(dto.logo),
    path,
    description: asNullableString(dto.description),
    visibility: toVisibility(dto.visibility),
    createdAtMillis: toMillis(dto.createdAt),
    upgraded: asBoolean(dto.upgraded),
  };
}

export function mapUser(dto: UserDto): UserSummary {
  const id = asString(dto.id);
  const username = asString(dto.userPath, id);

  return {
    id,
    email: asNullableString(dto.email),
    name: asString(dto.name, username || 'Unknown User'),
    username,
    photo: asNullableString(dto.photo),
    upgraded: asBoolean(dto.upgraded),
    teams: getJsonArray(dto.teams).map((team) => mapTeam(team as TeamDto)),
  };
}

/** Who is signed in, and the teams they are in. */
export function createHackmdAccount(settings: HackmdRequestSettings, cache: HackmdCache) {
  const request = createHackmdRequest(settings);
  const readUser = async (send: typeof request, signal?: AbortSignal) => mapUser((await send<UserDto>('/me', { signal })).data!);
  return {
    /** Whose token this is, before it is stored. */
    async validateToken(token: string, signal?: AbortSignal) {
      const typed = token.trim();
      if (!typed) throw new Error('Enter a HackMD API token before testing it.');
      return readUser(createHackmdRequest({ ...settings, readToken: async () => typed }), signal);
    },
    getCurrentUser: (signal?: AbortSignal) => cache.load('currentUser', readUser(request, signal)),
    listTeams: (signal?: AbortSignal) => cache.load('teams', request<TeamDto[]>('/teams', { signal }).then(({ data }) => data!.map(mapTeam))),
  };
}
