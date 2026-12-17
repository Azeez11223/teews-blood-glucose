import { useState } from "react";
import { UserPlus } from "lucide-react";
import LoadState from "@/components/LoadState";
import { ActionError, Confirm, Field, Pager } from "@/components/Controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import api from "@/services/api";
import ContactForm from "@/components/auth/ContactForm";
import { CredentialFields } from "@/components/sharing/DoctorProfile";
import PatientRecord from "./PatientRecord";

function AdminEditor({ account, refresh }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    action.run(() => account
      ? api.patch(`/admin/admins/${account.id}`, body)
      : api.post("/admin/admins", body),
    () => { setOpen(false); refresh(); });
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={account ? "outline" : "default"}>
          {account ? "Edit" : <><UserPlus />Create admin</>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{account ? "Edit admin" : "New admin"}</DialogTitle>
        <DialogDescription>
          {account ? "Saving will sign this admin out." : "Admins can review doctors and manage patient and doctor accounts."}
        </DialogDescription>
        <form className="grid gap-4" onSubmit={submit}>
          <Field name="name" label="Full name" defaultValue={account?.name} maxLength={100} required />
          <Field name="email" label="Email" type="email" defaultValue={account?.email} maxLength={150} required />
          {!account && <Field name="password" label="Password (12+ characters)" type="password" minLength={12} autoComplete="new-password" required />}
          <ActionError error={action.error} />
          <Button disabled={action.pending}>{account ? "Save admin" : "Create account"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProfileEditor({ account, refresh }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="outline">Edit profile</Button></DialogTrigger>
      <DialogContent>
        <DialogTitle className="wrap-anywhere">Edit {account.role} profile</DialogTitle>
        <DialogDescription className="wrap-anywhere">{account.name} · Account #{account.id}</DialogDescription>
        <ContactForm account={account} administrative onSaved={() => { setOpen(false); refresh(); }} />
      </DialogContent>
    </Dialog>
  );
}

function Review({ id, done, isSuper }) {
  const path = `/admin/doctors/${id}`;
  const { data, error, retry } = useResource(path);
  const action = useAction();
  const [editing, setEditing] = useState(false);
  if (!data) return <LoadState error={error} retry={retry} />;
  const { profile } = data;
  const fields = [
    ["Email address", profile.email], ["Phone number", profile.phone],
    ["Specialization", profile.specialization], ["Qualification", profile.qualification],
    ["Registration number", profile.registration_number], ["Experience (years)", profile.experience_years],
  ];
  if (editing && isSuper) return (
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      action.run(() => api.put(path, { ...fields, submission: profile.submission }), done);
    }}>
      <p className="text-muted-foreground text-sm">Saving requires a new review. Patient access pauses until approval.</p>
      <CredentialFields profile={profile} />
      <ActionError error={action.error} />
      <Button disabled={action.pending}>Save credentials for review</Button>
    </form>
  );
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      decision: event.nativeEvent.submitter.value, submission: profile.submission,
      note: form.get("note"), reviewed: form.has("reviewed"),
    };
    action.run(() => api.patch(path, body), done);
  }
  return (
    <>
      <dl className="bg-muted/60 grid gap-3 rounded-xl p-4 text-sm wrap-anywhere">
        {fields.map(([label, value]) => (
          <div key={label}><dt className="text-muted-foreground text-xs">{label}</dt><dd>{value ?? "Not submitted"}</dd></div>
        ))}
      </dl>
      {isSuper && <Button variant="outline" onClick={() => setEditing(true)}>Edit credentials</Button>}
      {profile.verified_at && (
        <p className="text-sm wrap-anywhere">
          {profile.verification_status} by {profile.reviewer} · {new Date(profile.verified_at).toLocaleString()}
          <br />{profile.review_note}
        </p>
      )}
      {!profile.registration_number && <p className="text-sm">Waiting for this doctor to submit credentials.</p>}
      {profile.registration_number && profile.is_active && profile.verification_status === "pending" && (
        <form onSubmit={submit} className="grid gap-4">
          <Field multiline label="Review note (visible to the doctor)" name="note" maxLength={500} required />
          <label className="flex items-start gap-2 text-sm">
            <input className="mt-1" type="checkbox" name="reviewed" required />
            I reviewed the evidence and checked the registration with the appropriate authority. The number alone is not proof.
          </label>
          <ActionError error={action.error} />
          <div className="flex gap-3">
            <Button disabled={action.pending} variant="outline" value="rejected">Reject</Button>
            <Button disabled={action.pending} value="verified">Approve doctor</Button>
          </div>
        </form>
      )}
    </>
  );
}

function DoctorReview({ account, refresh, isSuper }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="outline">Doctor details</Button></DialogTrigger>
      <DialogContent>
        <DialogTitle className="wrap-anywhere">{account.name}</DialogTitle>
        <DialogDescription>Review professional credentials before granting platform approval.</DialogDescription>
        <Review id={account.id} isSuper={isSuper} done={() => { setOpen(false); refresh(); }} />
      </DialogContent>
    </Dialog>
  );
}

const labels = { users: "User management", verification: "Doctor verification", admins: "Admin management" };

export default function Management({ section, isSuper, revision, refresh }) {
  const [filter, setFilter] = useState({
    role: { admins: "admin", verification: "doctor" }[section] ?? "",
    status: "", search: "", verification: "", page: 1, limit: 10,
  });
  const url = `/admin/users?${new URLSearchParams(filter)}`;
  const { data, retry, error } = useResource(url, revision);
  const bind = name => ({
    value: filter[name],
    onChange: e => setFilter({ ...filter, [name]: e.target.value, page: 1 }),
  });
  const roles = { "": "All roles", patient: "Patient", doctor: "Doctor" };
  if (isSuper) Object.assign(roles, { admin: "Admin", super_admin: "Super Admin" });
  return (
    <Card className="min-w-0 gap-5 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{labels[section]}</h2>
        {section === "admins" && <AdminEditor refresh={refresh} />}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Find an account" type="search" placeholder="Name, email or phone" maxLength={150} {...bind("search")} />
        <Field label="Status" options={{ "": "All accounts", active: "Active", inactive: "Inactive" }} {...bind("status")} />
        {section === "users" && <Field label="Role" options={roles} {...bind("role")} />}
        {section === "verification" && <Field label="Review" {...bind("verification")}
          options={{ "": "All reviews", pending: "Pending", verified: "Approved", rejected: "Rejected" }} />}
      </div>
      {!data ? <LoadState error={error} retry={retry} /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm max-md:block">
              <thead className="text-muted-foreground max-md:sr-only">
                <tr><th>Account</th><th>Role</th><th>Status</th><th className="text-right">Actions</th></tr>
              </thead>
              <tbody className="max-md:block">
                {data.users.map(user => (
                  <tr className="border-t max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-2 max-md:py-4" key={user.id}>
                    <td className="pr-4 wrap-anywhere max-md:w-full md:max-w-64 md:min-w-44 md:py-4">
                      <strong className="font-semibold">{user.name}</strong>
                      <p className="text-muted-foreground">{user.email}</p>
                      {user.phone && <p className="text-muted-foreground">{user.phone}</p>}
                      <p className="text-muted-foreground text-xs">Joined {new Date(user.created_at).toLocaleDateString()}</p>
                    </td>
                    <td className="pr-4 capitalize">{user.role.replace("_", " ")}
                      {user.verification_status && <p className="text-muted-foreground text-xs">{user.verification_status}</p>}
                    </td>
                    <td className="pr-4"><Badge variant={user.is_active ? "secondary" : "outline"}>{user.is_active ? "Active" : "Inactive"}</Badge></td>
                    <td className="max-md:w-full">
                      <div className="flex flex-wrap gap-2 md:justify-end">
                        {user.role === "patient" && <PatientRecord account={user} />}
                        {user.role === "doctor" && <DoctorReview account={user} refresh={refresh} isSuper={isSuper} />}
                        {isSuper && ["patient", "doctor"].includes(user.role) && <ProfileEditor account={user} refresh={refresh} />}
                        {user.role === "admin" && isSuper && <AdminEditor account={user} refresh={refresh} />}
                        {user.role !== "super_admin" && (
                          <Confirm title={`${user.is_active ? "Deactivate" : "Activate"} ${user.name}?`}
                            description={user.is_active ? "Active sessions will be invalidated." : "They will be able to sign in again."}
                            destructive={user.is_active} onSuccess={refresh}
                            trigger={<Button variant="outline" size="sm">{user.is_active ? "Deactivate" : "Activate"}</Button>}
                            request={() => api.patch(`/admin/users/${user.id}/status`, { is_active: !user.is_active })} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.users.length && <p className="text-muted-foreground text-sm">No matching accounts.</p>}
          <Pager data={data} setPage={page => setFilter({ ...filter, page })} />
        </>
      )}
    </Card>
  );
}
