"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Check,
  Copy,
  KeyRound,
  Pencil,
  UserCheck,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { BidiIsolate } from "@/components/shared/bidi-isolate";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { GRANTABLE_DESK_PERMISSIONS, type Permission } from "@/server/auth/permissions";
import type { ClinicRole } from "@/server/db/tenant";
import type { StaffMemberDto } from "@/server/services/workspace.service";

interface StaffManagementPanelProps {
  initialStaff: StaffMemberDto[];
  initialNextCursor: string | null;
  currentUserId: string;
  canManage: boolean;
}

interface AddStaffFormValues {
  displayName: string;
  email: string;
  role: "OWNER" | "DESK";
  initialPassword: string;
  permissions: Permission[];
}

/**
 * Clinic staff list, creation dialog (with one-time password reveal),
 * role/permission editing, and deactivation controls.
 */
export function StaffManagementPanel({
  initialStaff,
  initialNextCursor,
  currentUserId,
  canManage,
}: StaffManagementPanelProps) {
  const tSettings = useTranslations("settings");
  const tWorkspace = useTranslations("workspace");
  const tCommon = useTranslations("common");
  const tValidation = useTranslations("validation");

  const [staff, setStaff] = useState<StaffMemberDto[]>(initialStaff);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  // Add staff dialog state
  const [addOpen, setAddOpen] = useState(false);
  const [generatedPassword, setGeneratedPassword] = useState<string | null>(null);
  const [copiedPassword, setCopiedPassword] = useState(false);

  // Edit staff dialog state
  const [editingMember, setEditingMember] = useState<StaffMemberDto | null>(null);
  const [editRole, setEditRole] = useState<ClinicRole>("DESK");
  const [editPermissions, setEditPermissions] = useState<Permission[]>([]);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const addStaffSchema = z.object({
    displayName: z
      .string()
      .trim()
      .min(2, tValidation("minLength", { min: 2 }))
      .max(120),
    email: z.string().trim().email(tValidation("invalidEmail")),
    role: z.enum(["OWNER", "DESK"]),
    initialPassword: z
      .string()
      .refine(
        (value) => value.length === 0 || value.length >= 10,
        tValidation("minLength", { min: 10 })
      ),
    permissions: z.array(z.string()),
  });

  const {
    register,
    control,
    setValue,
    handleSubmit,
    reset: resetAddForm,
    formState: { errors, isSubmitting: isAdding },
  } = useForm<AddStaffFormValues>({
    resolver: zodResolver(addStaffSchema) as never,
    defaultValues: {
      displayName: "",
      email: "",
      role: "DESK",
      initialPassword: "",
      permissions: [],
    },
  });

  const selectedAddRole = useWatch({ control, name: "role" });
  const selectedAddPermissions = useWatch({ control, name: "permissions" });

  function toggleAddPermission(permission: Permission) {
    const exists = selectedAddPermissions.includes(permission);
    const next = exists
      ? selectedAddPermissions.filter((item) => item !== permission)
      : [...selectedAddPermissions, permission];
    setValue("permissions", next);
  }

  function toggleEditPermission(permission: Permission) {
    setEditPermissions((current) =>
      current.includes(permission)
        ? current.filter((item) => item !== permission)
        : [...current, permission]
    );
  }

  function openAddDialog() {
    setGeneratedPassword(null);
    setCopiedPassword(false);
    resetAddForm({
      displayName: "",
      email: "",
      role: "DESK",
      initialPassword: "",
      permissions: [],
    });
    setAddOpen(true);
  }

  function openEditDialog(member: StaffMemberDto) {
    setEditingMember(member);
    setEditRole(member.role);
    setEditPermissions(member.permissions);
  }

  async function handleCreateStaff(values: AddStaffFormValues) {
    try {
      const response = await fetch("/api/workspace/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: values.displayName,
          email: values.email,
          role: values.role,
          permissions: values.role === "DESK" ? values.permissions : [],
          ...(values.initialPassword.length > 0
            ? { initialPassword: values.initialPassword }
            : {}),
        }),
      });

      const payload = (await response.json()) as {
        membership?: StaffMemberDto;
        generatedPassword?: string;
        error?: { message?: string };
      };

      if (!response.ok || !payload.membership) {
        toast.error(payload.error?.message ?? tSettings("staffActionError"));
        return;
      }

      setStaff((prev) => [...prev, payload.membership as StaffMemberDto]);
      toast.success(tSettings("staffCreatedToast"));

      if (payload.generatedPassword) {
        setGeneratedPassword(payload.generatedPassword);
        resetAddForm();
      } else {
        setAddOpen(false);
      }
    } catch {
      toast.error(tSettings("staffActionError"));
    }
  }

  async function handleCopyPassword() {
    if (!generatedPassword) {
      return;
    }
    try {
      await navigator.clipboard.writeText(generatedPassword);
      setCopiedPassword(true);
      toast.success(tSettings("passwordCopiedToast"));
    } catch {
      toast.error(tSettings("staffActionError"));
    }
  }

  async function handleSaveEdit() {
    if (!editingMember || isSavingEdit) {
      return;
    }

    setIsSavingEdit(true);
    try {
      const response = await fetch(
        `/api/workspace/staff/${editingMember.membershipId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            role: editRole,
            permissions: editRole === "DESK" ? editPermissions : [],
          }),
        }
      );

      const payload = (await response.json()) as {
        membership?: StaffMemberDto;
        error?: { message?: string };
      };

      if (!response.ok || !payload.membership) {
        toast.error(payload.error?.message ?? tSettings("staffActionError"));
        return;
      }

      setStaff((prev) =>
        prev.map((item) =>
          item.membershipId === editingMember.membershipId
            ? (payload.membership as StaffMemberDto)
            : item
        )
      );
      toast.success(tSettings("staffUpdatedToast"));
      setEditingMember(null);
    } catch {
      toast.error(tSettings("staffActionError"));
    } finally {
      setIsSavingEdit(false);
    }
  }

  async function handleToggleActive(member: StaffMemberDto) {
    if (togglingId) {
      return;
    }

    setTogglingId(member.membershipId);
    try {
      const nextActive = !member.active;
      const response = await fetch(`/api/workspace/staff/${member.membershipId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });

      const payload = (await response.json()) as {
        membership?: StaffMemberDto;
        error?: { message?: string };
      };

      if (!response.ok || !payload.membership) {
        toast.error(payload.error?.message ?? tSettings("staffActionError"));
        return;
      }

      setStaff((prev) =>
        prev.map((item) =>
          item.membershipId === member.membershipId
            ? (payload.membership as StaffMemberDto)
            : item
        )
      );

      toast.success(
        nextActive
          ? tSettings("staffReactivatedToast")
          : tSettings("staffDeactivatedToast")
      );
    } catch {
      toast.error(tSettings("staffActionError"));
    } finally {
      setTogglingId(null);
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || isLoadingMore) {
      return;
    }

    setIsLoadingMore(true);
    try {
      const params = new URLSearchParams({
        limit: "20",
        includeInactive: "true",
        cursor: nextCursor,
      });
      const response = await fetch(`/api/workspace/staff?${params.toString()}`);
      if (!response.ok) {
        toast.error(tSettings("staffActionError"));
        return;
      }

      const payload = (await response.json()) as {
        items: StaffMemberDto[];
        nextCursor: string | null;
      };

      setStaff((prev) => [...prev, ...payload.items]);
      setNextCursor(payload.nextCursor);
    } catch {
      toast.error(tSettings("staffActionError"));
    } finally {
      setIsLoadingMore(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle className="text-lg font-semibold leading-[1.4]">
            {tSettings("staffTitle")}
          </CardTitle>
          <CardDescription className="text-sm leading-[1.6]">
            {tSettings("staffDescription")}
          </CardDescription>
        </div>

        {canManage ? (
          <Button type="button" onClick={openAddDialog}>
            <UserPlus data-icon="inline-start" aria-hidden="true" />
            {tSettings("addStaffButton")}
          </Button>
        ) : null}
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <div className="overflow-x-auto rounded-md border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tSettings("staffTableName")}</TableHead>
                <TableHead>{tSettings("staffTableEmail")}</TableHead>
                <TableHead>{tSettings("staffTableRole")}</TableHead>
                <TableHead>{tSettings("staffTableStatus")}</TableHead>
                {canManage ? (
                  <TableHead className="text-end">
                    {tSettings("staffTableActions")}
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.map((member) => {
                const isSelf = member.userId === currentUserId;
                const isBusy = togglingId === member.membershipId;

                return (
                  <TableRow key={member.membershipId}>
                    <TableCell className="font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <span>{member.displayName}</span>
                        {isSelf ? (
                          <Badge variant="secondary" className="text-xs">
                            {tSettings("youBadge")}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <BidiIsolate>{member.email}</BidiIsolate>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {tWorkspace(`roles.${member.role}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        tone={member.active ? "success" : "neutral"}
                        label={
                          member.active
                            ? tSettings("statusActive")
                            : tSettings("statusInactive")
                        }
                      />
                    </TableCell>
                    {canManage ? (
                      <TableCell className="text-end">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openEditDialog(member)}
                          >
                            <Pencil data-icon="inline-start" aria-hidden="true" />
                            {tSettings("editStaffButton")}
                          </Button>
                          <Button
                            type="button"
                            variant={member.active ? "ghost" : "outline"}
                            size="sm"
                            disabled={isSelf || isBusy}
                            onClick={() => handleToggleActive(member)}
                          >
                            {isBusy ? (
                              <Spinner className="size-3.5" aria-hidden="true" />
                            ) : member.active ? (
                              <UserMinus data-icon="inline-start" aria-hidden="true" />
                            ) : (
                              <UserCheck data-icon="inline-start" aria-hidden="true" />
                            )}
                            {member.active
                              ? tSettings("deactivateButton")
                              : tSettings("reactivateButton")}
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {nextCursor ? (
          <div className="flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoadingMore}
              onClick={handleLoadMore}
            >
              {isLoadingMore ? <Spinner className="size-4" aria-hidden="true" /> : null}
              {tSettings("loadMoreStaff")}
            </Button>
          </div>
        ) : null}
      </CardContent>

      {/* Add Staff Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{tSettings("addDialogTitle")}</DialogTitle>
            <DialogDescription>{tSettings("addDialogDescription")}</DialogDescription>
          </DialogHeader>

          {generatedPassword ? (
            <div className="flex flex-col gap-4 py-2">
              <Alert>
                <KeyRound className="size-4" aria-hidden="true" />
                <AlertTitle>{tSettings("generatedPasswordTitle")}</AlertTitle>
                <AlertDescription className="flex flex-col gap-3">
                  <span>{tSettings("generatedPasswordWarning")}</span>
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-secondary px-3 py-2 font-mono text-sm">
                    <BidiIsolate>{generatedPassword}</BidiIsolate>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCopyPassword}
                    >
                      {copiedPassword ? (
                        <Check data-icon="inline-start" aria-hidden="true" />
                      ) : (
                        <Copy data-icon="inline-start" aria-hidden="true" />
                      )}
                      {tSettings("copyPasswordButton")}
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
              <DialogFooter>
                <Button type="button" onClick={() => setAddOpen(false)}>
                  {tCommon("close")}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit(handleCreateStaff)}
              noValidate
              className="flex flex-col gap-4"
            >
              <FieldGroup>
                <Field data-invalid={Boolean(errors.displayName) || undefined}>
                  <FieldLabel htmlFor="staff-display-name">
                    {tSettings("displayNameLabel")}
                  </FieldLabel>
                  <Input
                    id="staff-display-name"
                    type="text"
                    placeholder={tSettings("displayNamePlaceholder")}
                    aria-invalid={Boolean(errors.displayName)}
                    disabled={isAdding}
                    {...register("displayName")}
                  />
                  <FieldError
                    errors={errors.displayName ? [errors.displayName] : undefined}
                  />
                </Field>

                <Field data-invalid={Boolean(errors.email) || undefined}>
                  <FieldLabel htmlFor="staff-email">
                    {tSettings("emailLabel")}
                  </FieldLabel>
                  <Input
                    id="staff-email"
                    type="email"
                    placeholder={tSettings("emailPlaceholder")}
                    aria-invalid={Boolean(errors.email)}
                    disabled={isAdding}
                    {...register("email")}
                  />
                  <FieldError errors={errors.email ? [errors.email] : undefined} />
                </Field>

                <Field>
                  <FieldLabel htmlFor="staff-role">{tSettings("roleLabel")}</FieldLabel>
                  <Controller
                    name="role"
                    control={control}
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={isAdding}
                      >
                        <SelectTrigger id="staff-role">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="DESK">
                            {tWorkspace("roles.DESK")}
                          </SelectItem>
                          <SelectItem value="OWNER">
                            {tWorkspace("roles.OWNER")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>

                <Field data-invalid={Boolean(errors.initialPassword) || undefined}>
                  <FieldLabel htmlFor="staff-initial-password">
                    {tSettings("initialPasswordLabel")}
                  </FieldLabel>
                  <Input
                    id="staff-initial-password"
                    type="password"
                    placeholder={tSettings("initialPasswordPlaceholder")}
                    aria-invalid={Boolean(errors.initialPassword)}
                    disabled={isAdding}
                    {...register("initialPassword")}
                  />
                  <FieldDescription>
                    {tSettings("initialPasswordDescription")}
                  </FieldDescription>
                  <FieldError
                    errors={
                      errors.initialPassword ? [errors.initialPassword] : undefined
                    }
                  />
                </Field>

                {selectedAddRole === "DESK" ? (
                  <Field>
                    <FieldLabel>{tSettings("extraPermissionsLabel")}</FieldLabel>
                    <FieldDescription>
                      {tSettings("extraPermissionsDescription")}
                    </FieldDescription>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {GRANTABLE_DESK_PERMISSIONS.map((permission) => (
                        <label
                          key={permission}
                          className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 py-2 text-xs text-foreground"
                        >
                          <input
                            type="checkbox"
                            checked={selectedAddPermissions.includes(permission)}
                            onChange={() => toggleAddPermission(permission)}
                            disabled={isAdding}
                            className="size-3.5 accent-primary"
                          />
                          <span>
                            {tSettings(
                              `permissions.${permission.replaceAll(".", "_")}`
                            )}
                          </span>
                        </label>
                      ))}
                    </div>
                  </Field>
                ) : null}
              </FieldGroup>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAddOpen(false)}
                  disabled={isAdding}
                >
                  {tCommon("cancel")}
                </Button>
                <Button type="submit" disabled={isAdding}>
                  {isAdding ? (
                    <>
                      <Spinner className="size-4" aria-hidden="true" />
                      {tSettings("creatingStaffSubmit")}
                    </>
                  ) : (
                    tSettings("createStaffSubmit")
                  )}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Staff Dialog */}
      <Dialog
        open={Boolean(editingMember)}
        onOpenChange={(open) => {
          if (!open) setEditingMember(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{tSettings("editDialogTitle")}</DialogTitle>
            <DialogDescription>
              {editingMember
                ? tSettings("editDialogDescription", {
                    name: editingMember.displayName,
                  })
                : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4 py-2">
            <Field>
              <FieldLabel htmlFor="edit-staff-role">
                {tSettings("roleLabel")}
              </FieldLabel>
              <Select
                value={editRole}
                onValueChange={(value) => setEditRole(value as ClinicRole)}
                disabled={isSavingEdit}
              >
                <SelectTrigger id="edit-staff-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DESK">{tWorkspace("roles.DESK")}</SelectItem>
                  <SelectItem value="OWNER">{tWorkspace("roles.OWNER")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            {editRole === "DESK" ? (
              <Field>
                <FieldLabel>{tSettings("extraPermissionsLabel")}</FieldLabel>
                <FieldDescription>
                  {tSettings("extraPermissionsDescription")}
                </FieldDescription>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {GRANTABLE_DESK_PERMISSIONS.map((permission) => (
                    <label
                      key={permission}
                      className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 py-2 text-xs text-foreground"
                    >
                      <input
                        type="checkbox"
                        checked={editPermissions.includes(permission)}
                        onChange={() => toggleEditPermission(permission)}
                        disabled={isSavingEdit}
                        className="size-3.5 accent-primary"
                      />
                      <span>
                        {tSettings(
                          `permissions.${permission.replaceAll(".", "_")}`
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </Field>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingMember(null)}
              disabled={isSavingEdit}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="button" onClick={handleSaveEdit} disabled={isSavingEdit}>
              {isSavingEdit ? <Spinner className="size-4" aria-hidden="true" /> : null}
              {tSettings("saveStaffSubmit")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
