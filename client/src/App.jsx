import { lazy, Suspense, useEffect, useState } from "react";
import {
  Bell, CalendarDays, ChartColumn, CircleCheck, ClipboardList, History, LayoutDashboard,
  LockKeyhole, LogOut, MessageSquareText, Plus, Settings, ShieldCheck, Stethoscope, UserCog, Users, X,
} from "lucide-react";
import Brand from "@/components/Brand";
import ThemeToggle from "@/components/ThemeToggle";
import LoginRegister from "@/components/auth/LoginRegister";
import ContactForm from "@/components/auth/ContactForm";
import GlucoseForm from "@/components/readings/GlucoseForm";
import ReadingHistory from "@/components/readings/ReadingHistory";
import Reports from "@/components/reports/Reports";
import Analytics from "@/components/reports/Analytics";
import DoctorDashboard from "@/components/sharing/DoctorDashboard";
import Chat from "@/components/sharing/Chat";
import ShareReports, { MyDoctors } from "@/components/sharing/ShareReports";
import { DashboardDoctors } from "@/components/sharing/DoctorFinder";
import DoctorProfile from "@/components/sharing/DoctorProfile";
import MedicalProfile from "@/components/sharing/MedicalProfile";
import { AdviceList, CareSummary } from "@/components/advice/Advice";
import { NotificationBell, NotificationHistory } from "@/components/Notifications";
import LoadState from "@/components/LoadState";
import { Feedback } from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import useAuth from "@/hooks/useAuth";
import { formatDate, todayISO } from "@/lib/date";
import { getStoredToken } from "@/lib/session";

const AdminDashboard = lazy(() => import("@/components/admin/AdminDashboard"));
const Security = lazy(() => import("@/components/auth/Security"));
const roles = { patient: "Patient", doctor: "Doctor", admin: "Admin", super_admin: "Super Admin" };
const careLinks = [
  ["advice", "Doctor advice", MessageSquareText],
  ["follow-ups", "Follow-ups", CalendarDays],
];

function navigation(user) {
  const links = [];
  if (user.role === "patient") {
    links.push(["overview", "Dashboard", LayoutDashboard], ["reports", "Glucose reports", ChartColumn],
      ["readings", "Reading history", History], ["doctors", "My doctors", Stethoscope], ...careLinks,
      ["profile", "My profile", UserCog]);
  } else if (user.role === "doctor") {
    if (user.verification_status === "verified") {
      links.push(["overview", "Dashboard", LayoutDashboard], ["patients", "Patient reports", ChartColumn],
        ["readings", "Reading history", History], ...careLinks);
    }
    links.push(["profile", "My profile", Stethoscope]);
  } else if (["admin", "super_admin"].includes(user.role)) {
    links.push(["overview", "Overview", LayoutDashboard], ["users", "Users", Users],
      ["verification", "Doctor verification", ShieldCheck]);
    if (user.role === "super_admin") links.push(["admins", "Admins", UserCog], ["settings", "Settings", Settings]);
    links.push(["audit", "Audit log", ClipboardList]);
  }
  return [...links, ["notifications", "Notifications", Bell], ["security", "Security", LockKeyhole]];
}

function PatientDashboard({ section, revision, refresh, onReadingChange, reportDate, setReportDate }) {
  if (section === "doctors") return <MyDoctors refresh={refresh} revision={revision} />;
  if (section === "advice" || section === "follow-ups") {
    return <AdviceList followUps={section === "follow-ups"} revision={revision} refresh={refresh} />;
  }
  if (section === "readings") return <ReadingHistory revision={revision} onChange={onReadingChange} />;
  if (section === "reports") return <Reports date={reportDate} setDate={setReportDate} revision={revision} />;
  return <>
    <Analytics date={reportDate} setDate={setReportDate} revision={revision} />
    <CareSummary revision={revision} />
    <DashboardDoctors refresh={refresh} revision={revision} />
  </>;
}

function Workspace({ user, section, revision, refresh, inbox, onReadingChange, reportDate, setReportDate, onProfile }) {
  const [accessId, setAccessId] = useState(null);
  const props = { section, revision, refresh };
  if (section === "notifications") return <NotificationHistory {...inbox} />;
  if (section === "security") return <Suspense fallback={<LoadState />}><Security /></Suspense>;
  if (section === "profile" && ["patient", "doctor"].includes(user.role)) {
    const token = getStoredToken();
    return <>
      <Card className="min-w-0 gap-4 p-5">
        <h2 className="text-xl font-semibold">My profile</h2>
        {user.role === "patient" ? <>
          <div className="bg-accent flex w-fit flex-wrap items-center gap-3 rounded-lg px-4 py-3 text-sm">
            <span>Patient ID</span>
            <strong className="text-primary font-mono text-base select-all">{user.patient_code}</strong>
          </div>
          <p className="text-muted-foreground text-sm">
            Your ID, name, phone and email appear on PDF reports you and your authorized doctors download.
          </p>
        </> : <p className="text-muted-foreground text-sm">
          Your phone number is private to you and account administrators. Your professional details and doctor code appear on shared PDF reports.
        </p>}
        <div className="max-w-lg">
          <ContactForm key={`${user.name}:${user.email}:${user.phone}`} account={user}
            onSaved={result => { if (token === getStoredToken()) onProfile(result, token); }} />
        </div>
      </Card>
      {user.role === "doctor" ? <DoctorProfile key={user.verification_status} refresh={refresh} revision={revision} />
        : <MedicalProfile />}
    </>;
  }
  if (user.role === "patient") return <PatientDashboard {...props} onReadingChange={onReadingChange}
    reportDate={reportDate} setReportDate={setReportDate} />;
  if (user.role === "doctor") {
    return <DoctorDashboard {...props} date={reportDate} setDate={setReportDate}
      accessId={accessId} setAccessId={setAccessId} />;
  }
  return (
    <Suspense fallback={<LoadState />}>
      <AdminDashboard {...props} isSuper={user.role === "super_admin"} />
    </Suspense>
  );
}

function Dashboard({ user, logout, onProfile }) {
  const [reportDate, setReportDate] = useState(todayISO);
  const [adding, setAdding] = useState(false);
  const [revision, setRevision] = useState(0);
  const [inboxRevision, setInboxRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [hash, setHash] = useState(() => location.hash.slice(1));
  const links = navigation(user);
  const [section] = links.find(([key]) => key === hash) ?? links[0];
  const refresh = () => setRevision(value => value + 1);
  const props = { section, revision, refresh };
  const inbox = { revision: inboxRevision, refresh: () => setInboxRevision(value => value + 1) };

  function handleReadingChange({ reading, message }) {
    setAdding(false);
    setNotice(message);
    if (reading) setReportDate(reading.reading_date);
    refresh();
  }

  useEffect(() => {
    function navigate() {
      setHash(location.hash.slice(1));
      window.scrollTo(0, 0);
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice, revision]);

  return (
    <Feedback.Provider value={setNotice}>
      <header className="bg-card border-b">
        <div className="relative mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3 py-4 sm:px-6">
          <Brand />
          <div className="flex min-w-0 items-center gap-1 sm:gap-3">
            <p className="hidden max-w-60 truncate text-sm font-medium sm:block">{user.name}</p>
            {(user.role === "patient" || (user.role === "doctor" && user.verification_status === "verified")) &&
              <Chat role={user.role} />}
            <NotificationBell {...inbox} />
            <ThemeToggle />
            <Button variant="outline" className="max-sm:size-9 max-sm:p-0" onClick={() => { history.replaceState(null, "", location.pathname); logout(); }} aria-label="Sign out">
              <LogOut /><span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1440px] items-start gap-5 px-3 py-5 sm:px-6 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-7 lg:py-8">
        <nav aria-label="Workspace" className="bg-card grid min-w-0 grid-cols-3 gap-1 rounded-xl border p-2 sm:flex sm:flex-wrap lg:sticky lg:top-5 lg:grid lg:grid-cols-1">
          {links.map(([key, label, Icon]) => (
            <a key={key} href={`#${key}`} aria-current={key === section ? "page" : undefined}
              className="text-muted-foreground hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-primary flex flex-col items-center gap-1 rounded-lg px-1 py-2 text-center text-xs font-medium sm:flex-row sm:gap-3 sm:px-3 sm:py-3 sm:text-left sm:text-sm">
              <Icon className="size-4 shrink-0" />{label}
            </a>
          ))}
        </nav>
        <main className="grid min-w-0 grid-cols-1 gap-5 sm:gap-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-muted-foreground mb-1 text-sm">{formatDate(todayISO())}</p>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-3xl font-semibold tracking-tight wrap-anywhere">
                  Hello, {user.name.trim().split(/\s+/)[0]}
                </h1>
                <Badge variant="secondary" className="bg-accent text-accent-foreground">
                  {roles[user.role]}
                </Badge>
              </div>
            </div>
            {user.role === "patient" && ["overview", "reports", "readings"].includes(section) && (
              <div className="flex flex-wrap gap-2">
                {section === "overview" && <ShareReports refresh={refresh} revision={revision} />}
                <Dialog open={adding} onOpenChange={setAdding}>
                  <DialogTrigger asChild><Button><Plus />Add a reading</Button></DialogTrigger>
                  <DialogContent>
                    <DialogTitle>Add a reading</DialogTitle>
                    <DialogDescription>Record a glucose measurement for one time slot.</DialogDescription>
                    <GlucoseForm onSaved={handleReadingChange} />
                  </DialogContent>
                </Dialog>
              </div>
            )}
          </div>
          <Workspace user={user} {...props} inbox={inbox} onReadingChange={handleReadingChange} onProfile={onProfile}
            reportDate={reportDate} setReportDate={setReportDate} />
        </main>
      </div>
      {notice && (
        <div role="status" className="bg-foreground text-background fixed bottom-6 left-1/2 z-50 flex w-max max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-xl py-2 pr-2 pl-4 text-sm shadow-lg">
          <CircleCheck className="size-4" />{notice}
          <Button variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setNotice("")}><X /></Button>
        </div>
      )}
    </Feedback.Provider>
  );
}

function ProtectedDashboard({ logout, login }) {
  const session = useResource("/session", 0, 30000);
  if (!session.data) return <LoadState error={session.error} retry={session.retry} />;
  function updateProfile(result, token) {
    login({ user: result.user, token: result.token ?? token });
    session.reload();
  }
  return <Dashboard key={session.data.user.id} user={session.data.user} logout={logout} onProfile={updateProfile} />;
}

export default function App() {
  const { user, login, logout, expired } = useAuth();
  return user
    ? <ProtectedDashboard key={user.id} logout={logout} login={login} />
    : <LoginRegister onLogin={login} expired={expired} />;
}
