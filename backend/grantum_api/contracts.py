from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from .link_verifier import normalize_and_validate_public_url


def _validate_optional_web_url(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        return ""
    lowered = trimmed.lower()
    if not lowered.startswith(("https://", "http://")):
        raise ValueError("Enter a valid http:// or https:// URL.")
    if any(ord(ch) < 32 or ch.isspace() for ch in trimmed):
        raise ValueError("URL cannot contain control characters or spaces.")
    return trimmed


Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
BountyTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Line = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
SummaryLine = Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)]
Version = Annotated[int, Field(ge=1, le=2_147_483_647)]
OutputKind = Literal["application", "pitch-deck", "document"]
Identifier = Annotated[
    str, StringConstraints(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_-]+$")
]
ProjectType = Literal[
    "Startup",
    "NGO",
    "R&D",
    "grant",
    "startup",
    "rd",
    "social",
    "invention",
    "other",
]
ProjectRole = Literal["Founder", "Co-Founder", "Member"]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class AccountPreferences(Payload):
    readNotificationIds: list[Annotated[str, Field(max_length=120)]] | None = Field(
        default=None, max_length=200
    )
    supportPromptDismissedAt: str | None = Field(default=None, max_length=64)
    activeProjectId: str | None = Field(default=None, max_length=64)
    activeChosenApplicationId: str | None = Field(default=None, max_length=64)


class AccountSettings(Payload):
    displayName: Title
    analyticsOptIn: bool | None = None
    digestEnabled: bool | None = None
    preferences: AccountPreferences | None = None


class StarterProject(Payload):
    name: Title
    projectType: Literal["Startup", "NGO", "R&D"]
    projectRole: ProjectRole


class OnboardingPayload(Payload):
    displayName: Title | None = None
    project: StarterProject


class ProjectDossier(Payload):
    mission: str = Field(default="", max_length=4000)
    problem: str = Field(default="", max_length=4000)
    solution: str = Field(default="", max_length=4000)
    beneficiaries: str = Field(default="", max_length=4000)
    budget: str = Field(default="", max_length=4000)
    region: str = Field(default="", max_length=500)
    entityType: str = Field(default="", max_length=120)
    teamLead: str = Field(default="", max_length=240)
    vaultDocs: list[Annotated[str, Field(max_length=180)]] = Field(
        default_factory=list, max_length=30
    )


class ProjectPayload(Payload):
    name: Title
    description: str = Field(default="", max_length=8000)
    region: str = Field(default="", max_length=500)
    legalEntity: str = Field(default="", max_length=120)
    projectType: ProjectType | None = None
    dossier: ProjectDossier | None = None


class ProjectCreate(ProjectPayload):
    requestKey: UUID


class ProjectUpdate(ProjectPayload):
    version: Version
    archived: bool = False
    changeSummary: SummaryLine = ""


class ProfileAuditFieldResult(Payload):
    key: Annotated[str, Field(max_length=40)]
    label: Annotated[str, Field(max_length=120)]
    score: int = Field(ge=0, le=100)
    status: Literal["needs-detail", "review-required", "audited"]
    note: str = Field(default="", max_length=500)


class ProjectAuditPayload(Payload):
    version: Version
    score: int = Field(ge=0, le=100)
    contentSignature: Annotated[str, Field(min_length=1, max_length=32768)]
    auditedAt: Annotated[str, Field(min_length=1, max_length=64)]
    fields: list[ProfileAuditFieldResult] = Field(default_factory=list, max_length=16)
    recommendations: list[Annotated[str, Field(max_length=400)]] = Field(
        default_factory=list, max_length=24
    )
    fieldFingerprints: dict[
        Annotated[str, Field(max_length=40)], Annotated[str, Field(max_length=4096)]
    ] = Field(default_factory=dict)


class MemberPayload(Payload):
    accountId: UUID
    role: Literal["editor", "reviewer", "viewer"]


class Section(Payload):
    name: Title
    text: str = Field(max_length=16000)
    id: str | None = Field(default=None, max_length=64)
    description: str | None = Field(default=None, max_length=2000)
    evidence: str | None = Field(default=None, max_length=2048)
    isCustom: bool | None = None


class AttemptPayload(Payload):
    projectId: UUID
    grantId: Identifier | None = None
    requestKey: UUID
    title: Title
    templateKind: ProjectType = "grant"
    sections: list[Section] | None = Field(default=None, max_length=30)


class BudgetLine(Payload):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
    amountMinor: int = Field(ge=0, le=100_000_000_000)
    currency: Literal["USD", "EUR", "KZT", "GBP"]


class BudgetConfigItem(Payload):
    id: Annotated[str, Field(max_length=64)]
    description: str = Field(default="", max_length=240)
    quantity: str = Field(default="", max_length=32)
    unitRate: str = Field(default="", max_length=32)


class BudgetConfig(Payload):
    fundingCap: str = Field(default="", max_length=32)
    overheadPctCap: str = Field(default="", max_length=16)
    overheadAmount: str = Field(default="", max_length=32)
    items: list[BudgetConfigItem] = Field(default_factory=list, max_length=50)


class PitchSlidePayload(Payload):
    id: Annotated[str, Field(max_length=64)]
    title: Annotated[str, Field(max_length=160)]
    bulletPoints: str = Field(default="", max_length=4000)


class RequirementMappingPayload(Payload):
    id: Annotated[str, Field(max_length=64)]
    requirement: Annotated[str, Field(max_length=240)]
    sourceUrl: str = Field(default="", max_length=2048)
    sectionId: str = Field(default="", max_length=64)
    evidenceUrl: str = Field(default="", max_length=2048)
    owner: str = Field(default="", max_length=120)
    reviewStatus: Literal["drafting", "in-review", "approved"] = "drafting"

    @field_validator("sourceUrl", "evidenceUrl")
    @classmethod
    def check_urls(cls, value: str) -> str:
        return _validate_optional_web_url(value)


class WorkbenchMeta(Payload):
    pitchSlides: list[PitchSlidePayload] | None = Field(default=None, max_length=24)
    requirementMappings: list[RequirementMappingPayload] | None = Field(default=None, max_length=50)
    budgetConfig: BudgetConfig | None = None
    preflight: dict[str, object] | None = None
    activityLog: list[dict[str, object]] | None = Field(default=None, max_length=100)
    exportedFormats: list[Annotated[str, Field(max_length=24)]] | None = Field(
        default=None, max_length=12
    )
    auditedSignature: str | None = Field(default=None, max_length=650_000)
    submittedDestination: str | None = Field(default=None, max_length=2048)
    awardMeta: dict[str, object] | None = None

    @field_validator("submittedDestination")
    @classmethod
    def check_submitted_destination(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_optional_web_url(value)


class DraftUpdate(Payload):
    version: Version
    title: Title
    sections: list[Section] = Field(min_length=1, max_length=30)
    budget: list[BudgetLine] = Field(default_factory=list, max_length=50)
    outputs: list[OutputKind] = Field(
        default_factory=lambda: ["application"], min_length=1, max_length=3
    )
    exportNarrative: str = Field(default="", max_length=120_000)
    profileVersion: Version | None = None
    templateKind: ProjectType | None = None
    templateApplied: bool | None = None
    removedCatalogSections: list[Annotated[str, Field(max_length=120)]] | None = Field(
        default=None, max_length=40
    )
    workbenchMeta: WorkbenchMeta | None = None
    commitSummary: SummaryLine = ""

    @field_validator("sections")
    @classmethod
    def unique_section_names(cls, entries):
        if len({item.name.casefold() for item in entries}) != len(entries):
            raise ValueError("Section names must be unique.")
        return entries

    @field_validator("outputs")
    @classmethod
    def unique_output_kinds(cls, entries):
        if len(set(entries)) != len(entries):
            raise ValueError("Requested outputs must be unique.")
        return entries


class TaskUpdate(Payload):
    status: Literal["open", "verified", "marked_done"]


class WorkTransition(Payload):
    version: Version
    status: Literal["drafting", "review", "ready", "submitted", "awarded", "declined"]
    reference: Line | None = None


class OpportunityPayload(Payload):
    id: Identifier
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]
    funder: Title
    deadline: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=48)]
    amount: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    region: Title
    category: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    stage: str = Field(default="", max_length=48)
    participation: str = Field(default="", max_length=48)
    teamSize: str = Field(default="", max_length=32)
    summary: str = Field(min_length=1, max_length=8000)
    requirements: list[Title] = Field(min_length=1, max_length=30)
    eligibilityCriteria: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    ] = Field(default_factory=list, max_length=30)


class OpportunityUpdatePayload(Payload):
    id: Identifier | None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]
    funder: Title
    deadline: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=48)]
    amount: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    region: Title
    category: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    stage: str = Field(default="", max_length=48)
    participation: str = Field(default="", max_length=48)
    teamSize: str = Field(default="", max_length=32)
    summary: str = Field(min_length=1, max_length=8000)
    requirements: list[Title] = Field(min_length=1, max_length=30)
    eligibilityCriteria: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    ] = Field(default_factory=list, max_length=30)


class LinkVerifyPayload(Payload):
    url: str = Field(min_length=1, max_length=2048)


class BountyDetails(Payload):
    title: BountyTitle
    url: str = Field(min_length=1, max_length=2048)
    note: str = Field(default="", max_length=1000)
    region: str = Field(default="", max_length=160)
    prizePool: str = Field(default="", max_length=160)
    mission: str = Field(default="", max_length=500)
    linkConfirmed: bool = False
    priorityTag: str = Field(default="#medium-priority", max_length=32)

    @field_validator("url")
    @classmethod
    def validate_web_url(cls, value):
        normalized, err = normalize_and_validate_public_url(value)
        if not normalized:
            raise ValueError(err or "Enter a public HTTPS source link.")
        return normalized


class BountyPayload(BountyDetails):
    requestKey: UUID
    mode: Literal["draft", "submit"] = "submit"

    @model_validator(mode="after")
    def require_note_when_submitting(self):
        if self.mode == "submit" and not self.note.strip():
            raise ValueError("Enter supporting details before submitting for bounty review.")
        return self


class BountyResubmission(BountyDetails):
    version: Version
    submit: bool = True

    @model_validator(mode="after")
    def require_note_when_submitting(self):
        if self.submit and not self.note.strip():
            raise ValueError("Enter supporting details before submitting for bounty review.")
        return self


class BountyReview(Payload):
    version: Version
    status: Literal["approved", "rejected", "changes_requested"]
    note: Line


class TextDocument(Payload):
    name: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9 _.-]{1,110}\.(txt|md)$")]
    text: str = Field(min_length=1, max_length=100_000)

    @field_validator("text")
    @classmethod
    def no_control_characters(cls, value):
        if any(ord(char) < 32 and char not in "\n\r\t" for char in value):
            raise ValueError("Upload a plain UTF-8 text document.")
        return value


class VersionPayload(Payload):
    version: Version


class ExportPayload(VersionPayload):
    format: Literal["markdown", "notebook", "word", "pdf"]


class GrantVisitPayload(Payload):
    matchPct: int = Field(default=0, ge=0, le=100)
