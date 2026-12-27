import React, { useEffect, useState } from 'react';
import { cohortConfig, FACULTY_POSITIONS } from '../data/cohortConfig';
import { PROGRAMS, PROGRAM_OPTIONS, facultyProgram } from '../utils/programs';
import { formatDate, formatDateTime, formatLength, formatTimeRange } from './dateUtils';
import BroadcastBanner from './BroadcastBanner';
import OnboardingModal from './OnboardingModal';
import PrivacyPolicyModal from './PrivacyPolicyModal';
import {
  Box, Grid, Heading, Text, Button as ChakraButton, Table, Thead, Tbody, Tr, Th, Td, TableContainer,
  Badge, Input, VStack, HStack, useToast, FormControl, FormLabel, Flex,
  useColorModeValue,
  Modal, ModalOverlay, ModalContent, ModalHeader, ModalCloseButton, ModalBody, ModalFooter, useDisclosure
} from '@chakra-ui/react';
import { authFetch } from './authFetch';
import { refreshList } from '../utils/refreshList';
import { BOOKING_LEAD_HOURS, facultyStatusColor, facultyStatusLabel, facultyStatusOf, facultyStatusUntil, noticeWhenText } from './appointmentStatus';
import AppointmentDetailsDrawer from './AppointmentDetailsDrawer';
import { useDeepLink } from '../utils/useDeepLink';
import CancelReasonPicker, { STUDENT_CANCEL_REASONS, STUDENT_MISSED_REASONS } from './CancelReasonPicker';
import BulkCancelModal from './BulkCancelModal';
import FacultyScheduleModal from './FacultyScheduleModal';
import DashboardShell from './DashboardShell';
import PageTitle from './PageTitle';
import { PAGE_PAD, CARD_PAD, useNavPalette } from '../utils/uiTokens';
import RequestList from './RequestList';
import SearchableSelect from './SearchableSelect';
import WelcomeHeader from './WelcomeHeader';
import ProfilePage from './ProfilePage';
import { GENDER_OPTIONS, matchesGender, GenderBadge, PersonCell, FilterField, FilterPanel } from './PeopleUi';
import { manilaToday, addDaysIso, mondayOf, weeksBetween, weekLabel } from '../utils/weekUtils';
import WeeklyBookingCalendar from './WeeklyBookingCalendar';
import { friendlyError, responseError } from '../utils/friendlyError';
import BookingConfirmModal from './BookingConfirmModal';
import GroupSessionModal from './GroupSessionModal';
import type { SessionView } from './GroupSessionModal';
import HistoryPage from './HistoryPage';
import { usePersistentPage } from '../utils/usePersistentPage';

const PURPOSE_OPTIONS = [
  'Capstone / Thesis Consultation',
  'Programming / Code Debugging Assistance',
  'Academic Advising / Curriculum & Subject Enlistment',
  'OJT / Internship / Practicum Guidance',
  'Grade Dispute / Clearance for "INC" (Incomplete)',
  'Exam / Quiz Result Review',
  'Submission of Delayed Work / Make-up Requirements',
  'Others',
];

// "2026-10-19" -> "Mon, Oct 19" (T00:00:00 keeps it in local time, see dateUtils.ts)
const formatDatePreview = (val: string) => {
  if (!val) return '';
  const d = new Date(`${val}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
};

// Matches the dayOfWeek convention used on the faculty side (1 = Mon ... 6 = Sat)
export default function StudentDashboard() {
  const toast = useToast();
  const userName = localStorage.getItem('userName') || 'Student';
  const userId = localStorage.getItem('userId') || '';
  const credentialReviewRequired = localStorage.getItem('credentialConfirmationRequired') === 'true';
  // Read-only mode: until the profile (incl. a valid ID) is complete, students can browse but not book.
  const profileComplete = localStorage.getItem('onboardingComplete') !== 'false';
  const { isOpen: isProfileOpen, onOpen: onProfileOpen, onClose: onProfileClose } = useDisclosure();
  const { isOpen: isPrivacyOpen, onOpen: onPrivacyOpen, onClose: onPrivacyClose } = useDisclosure();
  useEffect(() => { if (!profileComplete && !credentialReviewRequired) onProfileOpen(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const studentPages = ['home', 'appointments', 'requests', 'profile', 'history'] as const;
  const [activePage, setActivePage] = usePersistentPage(
    'student-dashboard-page', studentPages, credentialReviewRequired ? 'profile' : 'home',
    credentialReviewRequired ? 'profile' : undefined,
  );
  // Notification links: ?page= switches page, ?apt= opens that appointment's details
  const { aptId, closeApt } = useDeepLink(credentialReviewRequired ? ['profile'] as const : studentPages, setActivePage);
  useEffect(() => { if (credentialReviewRequired) closeApt(); }, [credentialReviewRequired, closeApt]);
  const [faculty, setFaculty] = useState<any[]>([]);
  const [studentSection] = useState(localStorage.getItem('programPosition') || '');
  // The student's own program ("BS COMSCI 2A" -> "BS COMSCI"); '' when it is missing or not one of the three. It is only the starting
  // value of the Program filters below: the student can switch to any other program or to all programs.
  const studentProgram = (() => { const m = studentSection.trim().match(/^(.*\S)\s+\d+[A-Za-z]+$/); return m && PROGRAMS.includes(m[1]) ? m[1] : ''; })();
  // A faculty member with no program saved yet is shown under every program, so nobody disappears from the list.
  const inProgram = (f: any, program: string) => !program || facultyProgram(f) === program || facultyProgram(f) === '';

  // Faculty Status: search + filters (Gender, Position, Status) and the master-schedule dialog
  const [statusSearch, setStatusSearch] = useState('');
  const [fGender, setFGender] = useState('');
  const [fPosition, setFPosition] = useState('');
  const [fProgram, setFProgram] = useState(studentProgram);
  const [fStatus, setFStatus] = useState('');
  const { isOpen: isMasterOpen, onOpen: onMasterOpen, onClose: onMasterClose } = useDisclosure();
  const [masterFaculty, setMasterFaculty] = useState<any>(null);
  const openMaster = (prof: any) => { setMasterFaculty(prof); onMasterOpen(); };

  const [selectedFaculty, setSelectedFaculty] = useState('');
  const [facultySearch, setFacultySearch] = useState('');
  const [bProgram, setBProgram] = useState(studentProgram); // Book Consultation: program shown in the professor list
  // Bookable slots for the chosen professor (hourly pieces of official + added consultation hours, next 4 weeks)
  const [slots, setSlots] = useState<any[]>([]);
  const [busy, setBusy] = useState<any[]>([]);           // class and already-booked times (no names), for the calendar
  const [leadHours, setLeadHours] = useState(BOOKING_LEAD_HOURS);
  const [confirmOpen, setConfirmOpen] = useState(false); // the "Request this consultation" panel
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(''); // "YYYY-MM-DD|HH:MM"
  const [partTime, setPartTime] = useState(false); // Doc 3 Q5: the chosen faculty member is part-time
  const [weekOffset, setWeekOffset] = useState(0); // 0 = the current week; the booking window is 4 weeks ahead
  const [movedNote, setMovedNote] = useState(false); // true when the calendar jumped ahead by itself
  const [aptReason, setAptReason] = useState('');
  const [aptPurpose, setAptPurpose] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  const [myRequests, setMyRequests] = useState<any[]>([]);
  const [detailsId, setDetailsId] = useState<string | null>(null); // the request whose View Details panel is open
  const [bulkOpen, setBulkOpen] = useState(false);
  const { isOpen: isSummaryOpen, onOpen: onSummaryOpen, onClose: onSummaryClose } = useDisclosure();
  const [summaryApt, setSummaryApt] = useState<any>(null);
  const viewAccomplishment = (apt: any) => { setSummaryApt(apt); onSummaryOpen(); };

  const palette = useNavPalette();
  const cardBg = palette.surface;
  const borderColor = palette.border;
  const textColor = palette.text;
  const mutedText = palette.textMid;
  const facultyRowHoverBg = useColorModeValue('gray.50', 'whiteAlpha.100');
  const readOnlyFieldBg = useColorModeValue('gray.50', 'whiteAlpha.100'); // hooks must run on every render, never inside conditional JSX

  const fetchData = () => {
    refreshList(authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/status`), setFaculty);
    if (userId) refreshList(authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/appointments/student/${userId}`), setMyRequests);
  };

  const formatTime = (timeStr: string) => {
    if (!timeStr) return '';
    const normalized = timeStr.replace(/-/g, ':');
    const parts = normalized.split(':');
    if (parts.length < 2) return normalized;
    const hours = parseInt(parts[0], 10);
    const minutes = parts[1].padStart(2, '0');
    if (Number.isNaN(hours)) return normalized;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const h12 = hours % 12 === 0 ? 12 : hours % 12;
    return `${h12}:${minutes} ${ampm}`;
  };

  useEffect(() => {
    fetchData();
    const intervalId = setInterval(fetchData, 5000);
    return () => clearInterval(intervalId);
  }, [userId]);

  // When a professor is chosen, load their open consultation slots. Refreshed every 15 s so the
  // pending counts and taken slots stay current while the student is choosing.
  useEffect(() => {
    setSelectedSlot('');
    setConfirmOpen(false);
    setWeekOffset(0);
    setMovedNote(false);
    setPartTime(false);
    if (!selectedFaculty) { setSlots([]); setBusy([]); return; }
    let alive = true;
    const load = (first: boolean) => {
      if (first) setScheduleLoading(true);
      authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/slots/${selectedFaculty}`)
        .then(res => res.json())
        .then(data => {
          if (alive && Array.isArray(data.slots)) {
            setSlots(data.slots); setBusy(Array.isArray(data.busy) ? data.busy : []);
            setLeadHours(data.leadHours || BOOKING_LEAD_HOURS);
            setPartTime(Boolean(data.partTime));
            // First load only (never on the 15-second refresh, so the student is not moved while looking):
            // if this week has nothing left to request, open the first week that does.
            if (first) {
              const firstOpen = data.slots[0]; // the server sorts slots by date and time
              const jump = firstOpen ? weeksBetween(mondayOf(manilaToday()), mondayOf(firstOpen.date)) : 0;
              if (jump > 0) { setWeekOffset(jump); setMovedNote(true); }
            }
          }
        })
        .catch(() => { if (alive && first) { setSlots([]); setBusy([]); } })
        .finally(() => { if (alive && first) setScheduleLoading(false); });
    };
    load(true);
    const id = setInterval(() => load(false), 15000);
    return () => { alive = false; clearInterval(id); };
  }, [selectedFaculty]);

  // Week-by-week view: Monday to Sunday, never earlier than the current week, never past the booking window.
  const todayIso = manilaToday();
  const thisMonday = mondayOf(todayIso);
  const maxWeekOffset = weeksBetween(thisMonday, mondayOf(addDaysIso(todayIso, 27)));
  const weekStart = addDaysIso(thisMonday, weekOffset * 7);
  // CCIS Sync 15: only consultation hours (official and added) can be requested, so a week may have none at all.
  const weekEnd = addDaysIso(weekStart, 6);
  const nothingThisWeek = !slots.some(s => s.date >= weekStart && s.date <= weekEnd);

  const slotKey = (sl: any) => `${sl.date}|${sl.start}`;
  const slotLabel = (sl: any) => `${formatDatePreview(sl.date)} · ${formatTime(sl.start)} – ${formatTime(sl.end)}`;
  const chosenSlot = slots.find(sl => slotKey(sl) === selectedSlot);

  // Clicking a calendar cell: choose that hour and open the confirm panel (read-only mode cannot book).
  // Doc 3 Q5: the last open slot of a part-time faculty member's day asks first (they may have left campus by then).
  const [lastSlotWarn, setLastSlotWarn] = useState<any>(null);
  const openConfirm = (sl: any) => { setSelectedSlot(slotKey(sl)); setConfirmOpen(true); };
  const pickSlot = (sl: any) => {
    if (!profileComplete) {
      toast({ title: 'Read-only mode', description: 'Complete your profile details and ID verification to unlock consultation requests.', status: 'warning', position: 'top' });
      return;
    }
    if (sl.lastOfDay) { setLastSlotWarn(sl); return; }
    openConfirm(sl);
  };

  // If the chosen hour is taken or closes while the panel is open (the list refreshes every 15 seconds), say so.
  useEffect(() => {
    if (confirmOpen && selectedSlot && !chosenSlot) {
      setConfirmOpen(false); setSelectedSlot('');
      toast({ title: 'That time is no longer available', description: 'Someone else got it, or it is too close to the start time. Please choose another hour.', status: 'info', position: 'top' });
    }
  }, [confirmOpen, selectedSlot, chosenSlot]); // eslint-disable-line react-hooks/exhaustive-deps

  // Professors the student has booked before, most recent first (shown by default and pinned to the top).
  const recommendedIds: string[] = React.useMemo(() => {
    const seen: string[] = [];
    myRequests.forEach((r: any) => { const id = r.facultyId?._id; if (id && !seen.includes(id)) seen.push(id); });
    return seen;
  }, [myRequests]);

  // Keep the student-facing faculty filter aligned with the approved Provision Account roles.
  const positionOptions = FACULTY_POSITIONS;
  const normalizeFacultyPosition = (rawPosition: string = '') => {
    const raw = rawPosition.trim().toLowerCase();
    if (!raw) return '';
    if (raw.includes('dean')) return 'Dean';
    if (raw.includes('librarian')) return 'Librarian';
    if (raw.includes('program head') || raw.includes('programhead')) {
      if (/blis|library and information science/.test(raw)) return 'Program Head (BLIS)';
      if (/comsci|computer science|bscs/.test(raw)) return 'Program Head (BS COMSCI)';
      if (/bsit|bs info|information technology|\bit\b/.test(raw)) return 'Program Head (BS INFO)';
      return '';
    }
    if (/faculty|instructor/.test(raw)) return 'Faculty';
    return '';
  };
  const statusGroups: Record<string, string[]> = {
    IN_CLASS: ['IN_CLASS'], IN_CONSULTATION: ['IN_CONSULTATION', 'CONSULTATION_HOURS'], VACANT: ['VACANT', 'AVAILABLE'], ON_LEAVE: ['ON_LEAVE'],
  };
  const namedStatuses = Object.values(statusGroups).flat();
  const matchesStatus = (st: string) => fStatus === 'OTHER' ? !namedStatuses.includes(st) : statusGroups[fStatus].includes(st);
  const statusFiltered = faculty.filter(f =>
    f.name.toLowerCase().includes(statusSearch.toLowerCase()) &&
    matchesGender(f.gender, fGender) &&
    (!fPosition || normalizeFacultyPosition(f.programPosition || '') === fPosition) &&
    inProgram(f, fProgram) &&
    (!fStatus || matchesStatus(facultyStatusOf(f)))
  );

  const matchingFaculty = faculty.filter(f => f.name.toLowerCase().includes(facultySearch.toLowerCase()));
  const recommendedFaculty = recommendedIds.map(id => matchingFaculty.find(f => f._id === id)).filter(Boolean) as any[];
  // With nothing typed only the recommendations show; once the student types, they stay pinned on top.
  // Typing searches ALL professors (any program). With nothing typed the list is the chosen program (the student's own by default).
  const programFaculty = faculty.filter(f => inProgram(f, bProgram));
  const filteredFaculty = [
    ...recommendedFaculty,
    ...(facultySearch.trim() ? matchingFaculty : programFaculty).filter(f => !recommendedIds.includes(f._id)),
  ];

  const selectedFacultyObj = faculty.find(f => f._id === selectedFaculty);

  // Validates "Your Section" against the real program/year/section structure (e.g. "BS INFO 4D"),
  // rather than trusting whatever was typed. Returns an error message, or null if valid.
  const validateStudentSection = (input: string): string | null => {
    const trimmed = input.trim();
    const match = trimmed.match(/^(.+)\s(\d)([A-Za-z])$/);
    if (!match) return 'Format must be like "BS INFO 4D" (program, year, section).';
    const [, program, year, letter] = match;
    const section = letter.toUpperCase();
    if (!cohortConfig[program]) return `"${program}" isn't a recognized program.`;
    if (!cohortConfig[program][year]) return `Year ${year} isn't valid for ${program}.`;
    if (!cohortConfig[program][year].includes(section)) return `Section ${section} isn't valid for ${program} Year ${year}.`;
    return null;
  };

  // Approved sessions for the same purpose that the student could join instead (shown inside the booking dialog).
  const [viewSession, setViewSession] = useState<(SessionView & { date: string; time: string }) | null>(null);
  const [groupOffers, setGroupOffers] = useState<{ groupId: string; time: string; duration: number; seatsLeft: number }[]>([]);
  useEffect(() => {
    setGroupOffers([]);
    if (!confirmOpen || !chosenSlot || !selectedFaculty || !aptPurpose || aptPurpose === 'Others') return;
    let cancelled = false;
    const q = new URLSearchParams({ facultyId: selectedFaculty, date: chosenSlot.date, time: chosenSlot.start, reason: aptPurpose });
    authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/group-offers?${q}`)
      .then(r => (r.ok ? r.json() : { offers: [] }))
      .then(d => { if (!cancelled) setGroupOffers(Array.isArray(d.offers) ? d.offers : []); })
      .catch(() => { /* offers are optional: the normal request still works */ });
    return () => { cancelled = true; };
  }, [confirmOpen, selectedSlot, selectedFaculty, aptPurpose]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAppointmentSubmit = async (e: React.FormEvent, joinGroupId?: string, joinInfo?: { date: string; time: string }) => {
    e.preventDefault();
    if (!profileComplete) {
      toast({ title: 'Read-only mode', description: 'Complete your profile details and ID verification to unlock consultation requests.', status: 'warning', position: 'top' });
      return;
    }

    const sectionError = validateStudentSection(studentSection);
    if (sectionError) {
      toast({ title: 'Invalid section', description: sectionError, status: 'warning' });
      return;
    }

    if (!chosenSlot && !joinGroupId) {
      toast({ title: 'Choose a time', description: 'Choose an open time on the calendar first.', status: 'warning', position: 'top' });
      return;
    }

    if (!aptReason.trim() && !joinGroupId) {
      toast({
        title: 'Purpose required',
        description: aptPurpose === 'Others'
          ? 'Please type your Purpose in the text box.'
          : 'Please select your Purpose.',
        status: 'warning',
      });
      return;
    }

    setIsSubmitting(true);
    
    try {
      const response = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/appointment`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentName: userName, studentSection, facultyId: selectedFaculty, date: chosenSlot?.date ?? joinInfo?.date, time: chosenSlot?.start ?? joinInfo?.time, reason: aptReason, ...(joinGroupId ? { joinGroupId } : {}) })
      });

      // 1. We must parse the JSON to read the custom error message from the backend
      const data = await response.json();

      // 2. === THE INTERCEPTOR ===
      // If the backend threw a 400 Bad Request (Class collision, Double-booking, or Spam)
      if (!response.ok) {
        throw responseError(response, data.error || 'Your request was not sent. Please try again.');
      }

      // 3. If it was mathematically safe and successful:
      toast({ 
        title: 'Consultation appointment requested', 
        description: 'Your request is Pending until the faculty member approves or rejects it.',
        status: 'success', 
        duration: 3000,
        isClosable: true
      });
      
      setViewSession(null);
      setConfirmOpen(false);
      setSelectedFaculty(''); setSelectedSlot(''); setAptReason(''); setAptPurpose('');
      setActivePage('requests'); 
      fetchData(); 
      
    } catch (error: any) { 
      // 4. === THE SPAM BLOCKER TOAST ===
      // Catches the backend error and displays it loudly at the top of the screen
      toast({ 
        title: 'Could not send your request', 
        description: friendlyError(error, 'Your request was not sent. Please try again.', [429]), // 429 here is the weekly limit
        status: 'error', 
        duration: 6000, // Stays visible long enough for the student to read it
        isClosable: true,
        position: 'top'
      }); 
    }
    
    setIsSubmitting(false);
  };

  // Cancelling (pending or approved) asks for a reason first
  const [cancelTarget, setCancelTarget] = useState<any | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  const handleCancelAppointment = async () => {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const response = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/appointment/${cancelTarget._id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'CANCELLED BY STUDENT', reason: cancelReason })
      });
      if (response.ok) {
        toast({ title: cancelTarget.status === 'APPROVED' ? 'Consultation appointment cancelled' : 'Request cancelled', status: 'info' });
        setCancelTarget(null);
        fetchData();
      } else {
        const data = await response.json().catch(() => ({}));
        toast({ title: 'Could not cancel', description: friendlyError(responseError(response, data.error), 'Please try again.'), status: 'error' });
      }
    } catch (error) {
      toast({ title: 'Could not cancel', description: friendlyError(error, 'Please try again.'), status: 'error' });
    } finally { setCancelBusy(false); }
  };

  // The instructor did not show up: the student reports it with a reason (the faculty member sees it).
  const [missTarget, setMissTarget] = useState<any | null>(null);
  const [missReason, setMissReason] = useState('');
  const [missBusy, setMissBusy] = useState(false);

  const handleReportFacultyMissed = async () => {
    if (!missTarget) return;
    setMissBusy(true);
    try {
      const response = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/appointment/${missTarget._id}/faculty-missed`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: missReason })
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        toast({ title: 'Reported as Missed by Faculty', description: 'The faculty member has been notified, with your reason.', status: 'info' });
        setMissTarget(null);
        fetchData();
      } else {
        toast({ title: 'Could not report', description: friendlyError(responseError(response, data.error), 'Please try again.'), status: 'error' });
      }
    } catch (error) {
      toast({ title: 'Could not report', description: friendlyError(error, 'Please try again.'), status: 'error' });
    } finally { setMissBusy(false); }
  };

  return (
    <>
    <DashboardShell
      portalLabel="Student Portal"
      userName={userName}
      profileRequired={credentialReviewRequired}
      showMailbox={!credentialReviewRequired}
      nav={[
        { key: 'home', section: 'Find & Request', icon: 'users', label: 'Faculty Status', active: activePage === 'home', onClick: () => setActivePage('home') },
        { key: 'appointments', section: 'Find & Request', icon: 'calendarPlus', label: 'Consultation', active: activePage === 'appointments', onClick: () => setActivePage('appointments') },
        { key: 'requests', section: 'My Activity', icon: 'inbox', label: 'My Requests', badge: myRequests.filter(r => r.status === 'PENDING').length, active: activePage === 'requests', onClick: () => setActivePage('requests') },
        { key: 'history', section: 'My Activity', icon: 'file', label: 'History', active: activePage === 'history', onClick: () => setActivePage('history') },
        { key: 'profile', section: 'Account', icon: 'user', label: 'My Profile', active: activePage === 'profile', onClick: () => setActivePage('profile') },
      ]}
    >
        <WelcomeHeader name={userName} />
        <BroadcastBanner userRole="STUDENT" />
        <Box flex="1" minH={0} overflowY="auto" p={PAGE_PAD}>
          {activePage !== 'history' && <PageTitle>
            {activePage === 'home' && "Faculty Status"}
            {activePage === 'appointments' && "Consultation"}
            {activePage === 'requests' && "My Requests"}
            {activePage === 'profile' && "My Profile"}
          </PageTitle>}

          {activePage === 'profile' && <ProfilePage />}
          {activePage === 'history' && <HistoryPage />}

          {activePage === 'home' && (
            <Box bg={cardBg} p={6} borderRadius="lg" borderWidth="1px" borderColor={borderColor} shadow="sm">
              <FilterPanel
                shown={statusFiltered.length} total={faculty.length} noun="faculty"
                canClear={!!(statusSearch || fGender || fPosition || fProgram || fStatus)}
                onClear={() => { setStatusSearch(''); setFGender(''); setFPosition(''); setFProgram(''); setFStatus(''); }}
              >
                <FilterField label="Search">
                  <Input placeholder="Faculty name..." value={statusSearch} onChange={(e) => setStatusSearch(e.target.value)} color={textColor} borderColor={borderColor} bg={cardBg} />
                </FilterField>
                <FilterField label="Gender">
                  <SearchableSelect placeholder="All genders" value={fGender} onChange={setFGender} maxW="100%" options={GENDER_OPTIONS} />
                </FilterField>
                <FilterField label="Position">
                  <SearchableSelect placeholder="All positions" value={fPosition} onChange={setFPosition} maxW="100%"
                    options={positionOptions.map(p => ({ value: p, label: p }))} />
                </FilterField>
                <FilterField label="Program">
                  <SearchableSelect placeholder="All programs" value={fProgram} onChange={setFProgram} maxW="100%" searchable={false} options={PROGRAM_OPTIONS} />
                </FilterField>
                <FilterField label="Status">
                  <SearchableSelect placeholder="All statuses" value={fStatus} onChange={setFStatus} maxW="100%"
                    options={[
                      { value: 'IN_CLASS', label: 'In Class' },
                      { value: 'IN_CONSULTATION', label: 'In Consultation / Consultation Hours' },
                      { value: 'VACANT', label: 'Vacant' },
                      { value: 'ON_LEAVE', label: 'On Leave' },
                      { value: 'OTHER', label: 'Other (Meeting, Break, Out of Office)' },
                    ]} />
                </FilterField>
              </FilterPanel>
              <Text fontSize="xs" color={mutedText} mb={2}>
                Not Published means the faculty member has not shared their current status yet.
              </Text>
              <TableContainer>
                <Table variant="simple" size="md">
                  <Thead><Tr><Th color={mutedText}>Faculty Name</Th><Th color={mutedText}>Gender</Th><Th color={mutedText}>Status</Th><Th color={mutedText}>Announcements / Notices</Th></Tr></Thead>
                  <Tbody>
                    {statusFiltered.length === 0 && (
                      <Tr><Td colSpan={4}><Text color={mutedText} fontSize="sm">No faculty members match your search or filters.</Text></Td></Tr>
                    )}
                    {statusFiltered.map((prof) => {
                      return (
                        <Tr key={prof._id}>
                          <Td color={textColor}>
                            <PersonCell name={prof.name} sub={prof.programPosition} onClick={() => openMaster(prof)} title="View schedule" />
                          </Td>
                          <Td><GenderBadge gender={prof.gender} /></Td>
                          <Td>
                            <HStack>
                              <Badge colorScheme={facultyStatusColor(facultyStatusOf(prof))} px={3} py={1} borderRadius="full">
                                {facultyStatusLabel(facultyStatusOf(prof))}
                              </Badge>
                              {facultyStatusUntil(prof) && <Text fontSize="xs" color={mutedText}>{facultyStatusUntil(prof)}</Text>}
                            </HStack>
                          </Td>
                          <Td maxW="300px">
                            <VStack align="start" spacing={1}>
                              {(prof.notices || []).map((n: any) => (
                                <Badge key={n._id} colorScheme={facultyStatusColor(n.type)} textTransform="none" whiteSpace="normal" p={2} borderRadius="md">
                                  {n.type === 'IN_MEETING' ? 'Meeting' : 'Leave'}: {noticeWhenText(n)}{n.reason ? ` (${n.reason})` : ''}{n.makeUpInfo ? `. Make-up: ${n.makeUpInfo}` : ''}
                                </Badge>
                              ))}
                              {prof.flaggedDate && <Badge colorScheme="orange" textTransform="none" p={2} borderRadius="md">🗓️ Out on {prof.flaggedDate} {prof.flaggedReason ? `(${prof.flaggedReason})` : ''}</Badge>}
                              {!prof.flaggedDate && !(prof.notices || []).length && <Text color={mutedText} fontSize="sm">No current notices</Text>}
                            </VStack>
                          </Td>
                        </Tr>
                      );
                    })}
                  </Tbody>
                </Table>
              </TableContainer>
            </Box>
          )}

          {activePage === 'appointments' && (
            <Grid templateColumns={{ base: 'minmax(0, 1fr)', xl: '300px minmax(0, 1fr)' }} gap={6} alignItems="start">
              <Box bg={cardBg} p={CARD_PAD} borderRadius="lg" borderWidth="1px" borderColor={borderColor} shadow="sm">
                {!profileComplete && (
                  <Box mb={4} p={4} borderRadius="md" bg="orange.50" borderWidth="1px" borderColor="orange.300" color="orange.900">
                    <Text fontWeight="bold" mb={1}>Read-only mode</Text>
                    <Text fontSize="sm" mb={3}>Complete your profile details and ID verification to unlock consultation requests.</Text>
                    <ChakraButton size="sm" colorScheme="orange" onClick={onProfileOpen}>Complete profile</ChakraButton>
                  </Box>
                )}
                <VStack spacing={4} align="stretch">
                    <FormControl isRequired>
                      <FormLabel color={textColor}>Your Section</FormLabel>
                      <Input value={studentSection} isReadOnly color={textColor} borderColor={borderColor} bg={readOnlyFieldBg} cursor="not-allowed" />
                      <Text fontSize="xs" color={mutedText} mt={1}>From your account registration. Contact the System Administrator if this is wrong.</Text>
                    </FormControl>
                    <FormControl>
                      <FormLabel color={textColor}>Program</FormLabel>
                      <SearchableSelect placeholder="All programs" value={bProgram} onChange={setBProgram} maxW="100%" searchable={false} options={PROGRAM_OPTIONS} />
                      <Text fontSize="xs" color={mutedText} mt={1}>Starts on your own program. You can choose any faculty member: change the program, or type a name to search all.</Text>
                    </FormControl>
                    <FormControl isRequired>
                      <FormLabel color={textColor}>Select Faculty Member</FormLabel>
                      <Input
                        placeholder="Search faculty member by name..."
                        value={selectedFacultyObj ? selectedFacultyObj.name : facultySearch}
                        onChange={(e) => { setFacultySearch(e.target.value); setSelectedFaculty(''); }}
                        color={textColor} borderColor={borderColor} mb={2}
                      />
                      {!selectedFaculty && (facultySearch.trim() || filteredFaculty.length > 0 || !!bProgram) && (
                        <Box borderWidth="1px" borderColor={borderColor} borderRadius="md" maxH="180px" overflowY="auto">
                          {!facultySearch.trim() && filteredFaculty.length > 0 && (
                            <Text px={3} pt={2} fontSize="xs" color={mutedText}>Faculty members you requested before are on top. Type to search all.</Text>
                          )}
                          {filteredFaculty.length === 0 && (
                            <Text p={3} fontSize="sm" color={mutedText}>No faculty members found.</Text>
                          )}
                          {filteredFaculty.map(f => {
                            const unavailable = false; // closed times are not offered as slots; the professor can still be chosen for another day
                            return (
                              <Box
                                key={f._id}
                                p={3}
                                cursor={unavailable ? 'not-allowed' : 'pointer'}
                                opacity={unavailable ? 0.5 : 1}
                                _hover={unavailable ? {} : { bg: facultyRowHoverBg }}
                                onClick={() => { if (!unavailable) { setSelectedFaculty(f._id); setFacultySearch(''); } }}
                              >
                                <Text fontWeight="600" color={textColor} fontSize="sm">{f.name} {unavailable ? '(Unavailable)' : ''} {recommendedIds.includes(f._id) && <Badge ml={1} colorScheme="blue" fontSize="9px">Requested before</Badge>}</Text>
                                <Text fontSize="xs" color={mutedText}>{f.programPosition}</Text>
                              </Box>
                            );
                          })}
                        </Box>
                      )}
                      {selectedFaculty && (
                        <ChakraButton size="xs" variant="link" colorScheme="blue" onClick={() => { setSelectedFaculty(''); setFacultySearch(''); }}>Change faculty member</ChakraButton>
                      )}
                    </FormControl>
                </VStack>
              </Box>

              <Box bg={cardBg} p={CARD_PAD} borderRadius="lg" borderWidth="1px" borderColor={borderColor} shadow="sm" minW={0}>
                <Heading size="sm" color={textColor} mb={4}>
                  {selectedFacultyObj ? `${selectedFacultyObj.name}'s Weekly Calendar` : 'Select a faculty member to view their calendar'}
                </Heading>
                {!selectedFaculty && (
                  <Text fontSize="sm" color={mutedText}>Search and choose a faculty member to see their open times.</Text>
                )}
                {selectedFaculty && scheduleLoading && (
                  <Text fontSize="sm" color={mutedText}>Loading schedule...</Text>
                )}
                {selectedFaculty && !scheduleLoading && slots.length === 0 && (
                  <Text fontSize="sm" color={mutedText}>This faculty member has no consultation hours in the next 4 weeks.</Text>
                )}
                {selectedFaculty && !scheduleLoading && slots.length > 0 && (
                  <VStack align="stretch" spacing={4}>
                    <Flex align="center" justify="space-between" gap={2}>
                      <ChakraButton size="sm" variant="outline" isDisabled={weekOffset === 0} visibility={weekOffset === 0 ? 'hidden' : 'visible'} onClick={() => { setMovedNote(false); setWeekOffset(w => Math.max(0, w - 1)); }}>‹ Previous Week</ChakraButton>
                      <Text fontWeight="700" fontSize="sm" color={textColor} textAlign="center">{weekLabel(weekStart)}</Text>
                      <ChakraButton size="sm" variant="outline" isDisabled={weekOffset >= maxWeekOffset} onClick={() => { setMovedNote(false); setWeekOffset(w => Math.min(maxWeekOffset, w + 1)); }}>Next Week ›</ChakraButton>
                    </Flex>
                    {movedNote && (
                      <Text fontSize="xs" color={mutedText} textAlign="center">Nothing is left to request in the current week, so the calendar moved to the first week with open hours.</Text>
                    )}
                    {nothingThisWeek && (
                      <Text fontSize="sm" color={mutedText} textAlign="center" role="status">This faculty member has no consultation hours this week.</Text>
                    )}
                    {partTime && (
                      <Text fontSize="xs" color={mutedText} textAlign="center">This faculty member is part-time, so you can only request on the days they have classes.</Text>
                    )}
                    <WeeklyBookingCalendar
                      slots={slots} busy={busy} weekStart={weekStart} leadHours={leadHours}
                      selectedKey={selectedSlot} onPick={pickSlot}
                      onViewSession={(sess, date, start) => setViewSession({ groupId: sess.groupId, date, time: start, duration: sess.duration, reason: sess.reason, seatsLeft: sess.seatsLeft, whenLabel: `${formatDatePreview(date)} · ${formatTime(start)}` })}
                    />
                  </VStack>
                )}
              </Box>
            </Grid>
          )}

          {activePage === 'requests' && (
            <Box>
              <Flex justify="flex-end" mb={3}>
                <ChakraButton size="sm" colorScheme="red" variant="outline" onClick={() => setBulkOpen(true)}>Cancel several…</ChakraButton>
              </Flex>
              <BulkCancelModal isOpen={bulkOpen} onClose={() => setBulkOpen(false)} role="STUDENT" appointments={myRequests} onDone={fetchData} />
              <RequestList
                role="STUDENT"
                requests={myRequests}
                onViewDetails={setDetailsId}
                onCancel={(apt) => { setCancelReason(''); setCancelTarget(apt); }}
                onReportFacultyMissed={(apt) => { setMissReason(''); setMissTarget(apt); }}
                onViewAccomplishment={viewAccomplishment}
                onChanged={fetchData}
              />
            </Box>
          )}
        </Box>
    </DashboardShell>

      {/* Cancel dialog: reason is required (dropdown, or "Others" to type one) */}
      <Modal isOpen={!!cancelTarget} onClose={() => !cancelBusy && setCancelTarget(null)} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>{cancelTarget?.status === 'APPROVED' ? 'Cancel this consultation appointment?' : 'Cancel this request?'}</ModalHeader>
          <ModalCloseButton isDisabled={cancelBusy} />
          <ModalBody>
            {cancelTarget && (
              <Text fontSize="sm" mb={4} color={mutedText}>
                {cancelTarget.facultyId ? cancelTarget.facultyId.name : 'The faculty member'} — {formatDate(cancelTarget.date)} at {formatTime(cancelTarget.time)}.
                {cancelTarget.status === 'APPROVED' ? ' The faculty member already approved this, and will be notified.' : ''}
              </Text>
            )}
            {cancelTarget && (
              <CancelReasonPicker key={cancelTarget._id} options={STUDENT_CANCEL_REASONS} onChange={setCancelReason} />
            )}
          </ModalBody>
          <ModalFooter>
            <ChakraButton variant="ghost" mr={3} onClick={() => setCancelTarget(null)} isDisabled={cancelBusy}>Keep it</ChakraButton>
            <ChakraButton colorScheme="red" onClick={handleCancelAppointment} isLoading={cancelBusy} isDisabled={!cancelReason.trim()}>Confirm cancel</ChakraButton>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Report dialog: the instructor did not show up. A reason is required; the faculty member sees it. */}
      <Modal isOpen={!!missTarget} onClose={() => !missBusy && setMissTarget(null)} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Report Missed by Faculty?</ModalHeader>
          <ModalCloseButton isDisabled={missBusy} />
          <ModalBody>
            {missTarget && (
              <Text fontSize="sm" mb={4} color={mutedText}>
                {missTarget.facultyId ? missTarget.facultyId.name : 'The faculty member'} — {formatDate(missTarget.date)} at {formatTime(missTarget.time)}. The faculty member will be notified and will see your reason.
              </Text>
            )}
            {missTarget && (
              <CancelReasonPicker key={missTarget._id} options={STUDENT_MISSED_REASONS} onChange={setMissReason} />
            )}
          </ModalBody>
          <ModalFooter>
            <ChakraButton variant="ghost" mr={3} onClick={() => setMissTarget(null)} isDisabled={missBusy}>Cancel</ChakraButton>
            <ChakraButton colorScheme="orange" onClick={handleReportFacultyMissed} isLoading={missBusy} isDisabled={!missReason.trim()}>Report</ChakraButton>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Accomplishment view: read-only summary of a signed-off consultation.
          The student can't edit this — only the faculty member who completed
          the consultation can write casePresented/interventionTaken,
          via FacultyDashboard's "Complete & Sign Off" form. */}
      <OnboardingModal
        isOpen={isProfileOpen}
        role="STUDENT"
        email={localStorage.getItem('userEmail') || ''}
        name={localStorage.getItem('userName') || ''}
        token={localStorage.getItem('token') || ''}
        onOpenPrivacy={onPrivacyOpen}
        onSkip={onProfileClose}
        onDone={(data) => {
          localStorage.setItem('userName', data.name);
          localStorage.setItem('token', data.token);
          localStorage.setItem('programPosition', data.programPosition || '');
          localStorage.setItem('onboardingComplete', 'true');
          localStorage.setItem('credentialConfirmationRequired', 'false');
          window.location.reload(); // refresh so every part of the dashboard uses the completed profile
        }}
      />
      <PrivacyPolicyModal isOpen={isPrivacyOpen} onClose={onPrivacyClose} />
      <Modal isOpen={!!lastSlotWarn} onClose={() => setLastSlotWarn(null)} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Last hour of the day</ModalHeader>
          <ModalCloseButton />
          <ModalBody>
            <Text fontSize="sm">This faculty member may no longer be on campus. Do you still want to request this time?</Text>
            {lastSlotWarn && <Text fontSize="xs" color="gray.500" mt={2}>{slotLabel(lastSlotWarn)}. This is the last open hour of a part-time faculty member's day.</Text>}
          </ModalBody>
          <ModalFooter>
            <ChakraButton variant="ghost" mr={3} onClick={() => setLastSlotWarn(null)}>Back</ChakraButton>
            <ChakraButton colorScheme="blue" onClick={() => { const sl = lastSlotWarn; setLastSlotWarn(null); if (sl) openConfirm(sl); }}>Continue</ChakraButton>
          </ModalFooter>
        </ModalContent>
      </Modal>
      <BookingConfirmModal
        isOpen={confirmOpen && !!chosenSlot}
        onClose={() => { setConfirmOpen(false); setSelectedSlot(''); }}
        facultyName={selectedFacultyObj ? selectedFacultyObj.name : ''}
        slot={chosenSlot}
        whenLabel={chosenSlot ? slotLabel(chosenSlot) : ''}
        purposeOptions={PURPOSE_OPTIONS}
        purpose={aptPurpose}
        // For every purpose except "Others" the dropdown choice IS the reason sent to the server; "Others" clears it so one must be typed.
        onPurposeChange={(value) => { setAptPurpose(value); setAptReason(value === 'Others' ? '' : value); }}
        reason={aptReason}
        onReasonChange={setAptReason}
        isSubmitting={isSubmitting}
        onSubmit={handleAppointmentSubmit}
        offers={groupOffers}
        formatTime={formatTime}
        onJoin={(groupId) => { const o = groupOffers.find(x => x.groupId === groupId); handleAppointmentSubmit({ preventDefault: () => {} } as React.FormEvent, groupId, o && chosenSlot ? { date: chosenSlot.date, time: o.time } : undefined); }}
        onViewOffer={(groupId) => {
          const o = groupOffers.find(x => x.groupId === groupId);
          if (o && chosenSlot) setViewSession({ groupId, date: chosenSlot.date, time: o.time, duration: o.duration, reason: aptPurpose, seatsLeft: o.seatsLeft, whenLabel: `${formatDatePreview(chosenSlot.date)} · ${formatTime(o.time)}` });
        }}
      />
      <GroupSessionModal
        session={viewSession}
        facultyName={selectedFacultyObj ? selectedFacultyObj.name : ''}
        isSubmitting={isSubmitting}
        onClose={() => setViewSession(null)}
        onJoin={(groupId) => viewSession && handleAppointmentSubmit({ preventDefault: () => {} } as React.FormEvent, groupId, { date: viewSession.date, time: viewSession.time })}
      />
      <AppointmentDetailsDrawer aptId={credentialReviewRequired ? null : detailsId ?? aptId} onClose={() => { setDetailsId(null); closeApt(); }} onChanged={fetchData} />
      <FacultyScheduleModal faculty={masterFaculty} isOpen={isMasterOpen} onClose={onMasterClose} />
      <Modal isOpen={isSummaryOpen} onClose={onSummaryClose} isCentered>
        <ModalOverlay />
        <ModalContent>
          <ModalHeader>Consultation Accomplishment</ModalHeader>
          <ModalCloseButton />
          <ModalBody pb={8}>
            <VStack align="stretch" spacing={4}>
              <Box>
                <Text fontSize="xs" fontWeight="700" color={mutedText} textTransform="uppercase">Faculty</Text>
                <Text color={textColor}>{summaryApt?.facultyId?.name || 'Unknown'}</Text>
              </Box>
              <Box>
                <Text fontSize="xs" fontWeight="700" color={mutedText} textTransform="uppercase">Date</Text>
                <Text color={textColor}>{formatDate(summaryApt?.date)}{summaryApt ? `, ${formatTimeRange(summaryApt.time, summaryApt.duration)}` : ''}</Text>
                <Text fontSize="sm" color={mutedText}>{formatLength(summaryApt?.duration)}</Text>
              </Box>
              <Box>
                <Text fontSize="xs" fontWeight="700" color={mutedText} textTransform="uppercase">Purpose</Text>
                <Text color={textColor}>{summaryApt?.reason || '—'}</Text>
              </Box>
              <Box>
                <Text fontSize="xs" fontWeight="700" color={mutedText} textTransform="uppercase">Case Presented</Text>
                <Text color={textColor}>{summaryApt?.casePresented || '—'}</Text>
              </Box>
              <Box>
                <Text fontSize="xs" fontWeight="700" color={mutedText} textTransform="uppercase">Intervention / Action Taken</Text>
                <Text color={textColor}>{summaryApt?.interventionTaken || '—'}</Text>
              </Box>
              <Box>
                <Text fontSize="xs" fontWeight="700" color={mutedText} textTransform="uppercase">Signed Off</Text>
                <Text color={textColor}>{formatDateTime(summaryApt?.completedAt)}</Text>
              </Box>
            </VStack>
          </ModalBody>
        </ModalContent>
      </Modal>
    </>

  );
}
