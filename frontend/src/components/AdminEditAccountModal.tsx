import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Checkbox, FormControl, FormHelperText, FormLabel, HStack, Input, Modal, ModalBody, ModalCloseButton, ModalContent, ModalHeader, ModalOverlay,
  SimpleGrid, Text, useColorModeValue, useToast,
} from '@chakra-ui/react';
import { authFetch } from './authFetch';
import { IdTray, isIdComplete, idRawOf } from './IdTray';
import SearchableSelect from './SearchableSelect';
import { cohortConfig, FACULTY_POSITIONS } from '../data/cohortConfig';
import { PROGRAM_OPTIONS, programOfPosition } from '../utils/programs';
import { EMPLOYMENT_OPTIONS } from '../utils/employment';
import { normalizePersonName } from '../utils/personName';
import { friendlyError, responseError } from '../utils/friendlyError';
import { draftsFromUser, carryProgram, missingFields, missingSentence, staffProgramOf, parseCohort } from '../utils/accountForm.ts';
import type { AccountDrafts, AccountRole, MissingField } from '../utils/accountForm.ts';
import ConfirmAction from './ConfirmAction';
import type { ConfirmConfig } from './ConfirmAction';
import { roleChangeText } from '../utils/roleChange.ts';
import type { OpenAppointments } from '../utils/roleChange.ts';
import { keepEarlierChoice } from '../utils/consultationRoles.ts';

// Admin > Faculty / Students > Edit. Name, gender, role, the School ID or Employee ID, and then for a student the program, year and
// section, for faculty the position, program and employment type, for a Dean the position and program (a Dean has no employment type).
// Every field is required except Gender (CCIS Sync 10; the server checks the saved account again). Each role keeps its own draft, so
// switching the Role back and forth loses nothing, and the details of an earlier role (remembered by the server) are shown again.
// A Program Head's program comes from the position. The email is shown but not editable. A role change signs the person out.
// Only the fields that changed are sent.

interface Props { user: any | null; onClose: () => void; onSaved: () => void }

const ROLE_OPTIONS = [{ value: 'STUDENT', label: 'Student' }, { value: 'FACULTY', label: 'Faculty' }, { value: 'DEAN', label: 'Dean' }];
const GENDER_CHOICES = [{ value: 'Male', label: 'Male' }, { value: 'Female', label: 'Female' }];
const POSITION_OPTIONS = FACULTY_POSITIONS.map(item => ({ value: item, label: item }));
const PROGRAMS = Object.keys(cohortConfig).map(p => ({ value: p, label: p }));
const ROLE_TITLE: Record<string, string> = { STUDENT: 'student', FACULTY: 'faculty', DEAN: 'Dean' };

function Row({ label, value }: { label: string; value?: string }) {
  const muted = useColorModeValue('#64748b', '#8fa6c4');
  return (
    <Box>
      <Text fontSize="xs" color={muted}>{label}</Text>
      <Text fontWeight="600" wordBreak="break-word">{value || '—'}</Text>
    </Box>
  );
}

// One dropdown, the same everywhere in this form.
function Pick({ label, value, onChange, options, isDisabled, helper }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; isDisabled?: boolean; helper?: string;
}) {
  return (
    <>
      <FormLabel fontSize="sm">{label}</FormLabel>
      <SearchableSelect portal searchable={false} clearable={false} ariaLabel={label} placeholder="Select" isDisabled={isDisabled}
        value={value} onChange={onChange} options={options} />
      {helper && <FormHelperText>{helper}</FormHelperText>}
    </>
  );
}

const EMPTY: AccountDrafts = { schoolId: '', employeeId: '', cohort: { program: '', year: '', section: '' }, staff: { position: '', program: '', employment: '' } };

export default function AdminEditAccountModal({ user, onClose, onSaved }: Props) {
  const toast = useToast();
  const [role, setRole] = useState<AccountRole>('STUDENT');
  const [name, setName] = useState('');
  const [gender, setGender] = useState('');
  const [d, setD] = useState<AccountDrafts>(EMPTY);
  const [tried, setTried] = useState(false);          // Save was pressed: show what is missing
  const [saving, setSaving] = useState(false);
  const [confirmRole, setConfirmRole] = useState<ConfirmConfig | null>(null); // the question before a role change
  // CCIS Sync 12: "Keep their earlier consultation records visible", ticked by default, read when the change is confirmed.
  const keepEarlier = useRef(true);

  // Start from the account's saved details each time a different account is opened
  useEffect(() => {
    if (!user) return;
    setRole(user.role); setName(normalizePersonName(user.name || '')); setGender(user.gender || '');
    setD(draftsFromUser(user)); setTried(false); setSaving(false); setConfirmRole(null);
  }, [user?._id]);

  if (!user) return null;

  const wasStudent = user.role === 'STUDENT';
  const isStudent = role === 'STUDENT';
  const isDean = role === 'DEAN';
  const idKind = isStudent ? 'STUDENT' : 'FACULTY';
  const idDraft = isStudent ? d.schoolId : d.employeeId;
  const setIdDraft = (v: string) => setD(prev => (isStudent ? { ...prev, schoolId: v } : { ...prev, employeeId: v }));
  const setCohort = (c: Partial<AccountDrafts['cohort']>) => setD(prev => ({ ...prev, cohort: { ...prev.cohort, ...c } }));
  const setStaff = (s: Partial<AccountDrafts['staff']>) => setD(prev => ({ ...prev, staff: { ...prev.staff, ...s } }));
  const savedCohort = parseCohort(wasStudent ? user.programPosition : '');
  const savedPosition = wasStudent ? '' : (user.programPosition || '');

  const nameClean = normalizePersonName(name);
  const idComplete = isIdComplete(idKind, idDraft);
  const currentIdYear = new Date().getFullYear();
  const idYearTooNew = idRawOf(idDraft).length >= 4 && Number(idRawOf(idDraft).slice(0, 4)) > currentIdYear;
  const missing = missingFields(role, nameClean, d, idComplete);
  const isMissing = (f: MissingField['field']) => tried && missing.some(m => m.field === f);
  const isHead = !isStudent && !!programOfPosition(d.staff.position); // a Program Head's program comes from the position

  // What changed, compared with the saved account
  const roleChanged = role !== user.role;
  const nameChanged = nameClean !== (user.name || '');
  const genderChanged = gender !== '' && gender !== (user.gender || '');
  const idChanged = idRawOf(idDraft) !== idRawOf((isStudent ? user.schoolId : user.facultyId) || '');
  const cohortChanged = isStudent && (roleChanged || d.cohort.program !== savedCohort.program || d.cohort.year !== savedCohort.year || d.cohort.section !== savedCohort.section);
  const positionChanged = !isStudent && (d.staff.position !== savedPosition || (roleChanged && wasStudent));
  const programChanged = !isStudent && !isHead && !!d.staff.program && (d.staff.program !== (user.program || '') || positionChanged);
  const employmentChanged = role === 'FACULTY' && !!d.staff.employment && d.staff.employment !== (user.employmentType || '');
  const anyChange = roleChanged || nameChanged || genderChanged || idChanged || cohortChanged || positionChanged || programChanged || employmentChanged;
  const legacyGender = !!user.gender && user.gender !== 'Male' && user.gender !== 'Female'; // the retired 'Prefer not to say'

  const chooseRole = (v: string) => {
    const next = v as AccountRole;
    setRole(next);
    setD(prev => carryProgram(prev, next)); // the Program both roles share; nothing else is reset
  };

  const askRoleChange = (open: OpenAppointments) => {
    const ask = roleChangeText({ name: user.name, fromRole: user.role, toRole: role, open });
    const keep = keepEarlierChoice(user.role, role);
    keepEarlier.current = true;
    setConfirmRole({
      title: ask.title, confirmLabel: ask.confirmLabel, run: () => save(open.pending + open.approved, keep ? keepEarlier.current : undefined),
      body: <>
        <Text fontWeight="semibold" mb={2}>{ask.count}</Text>
        {ask.effect && <Text mb={2}>{ask.effect}</Text>}
        <Text>{ask.logOut}</Text>
        {keep && (
          <Box mt={3}>
            <Checkbox defaultChecked onChange={(e) => { keepEarlier.current = e.target.checked; }}>{keep.label}</Checkbox>
            <Text fontSize="xs" color="gray.500" mt={1} ml={6}>{keep.help}</Text>
          </Box>
        )}
      </>,
    });
  };

  // A role change is sent twice: the server answers the first one with the number of open appointments, and the second one
  // carries the number the Admin confirmed. If more came in meanwhile, the server asks again.
  const save = async (confirmedOpenAppointments?: number, keepEarlierRecords?: boolean) => {
    if (missing.length) { setTried(true); return; }
    const body: Record<string, string | number | boolean> = {};
    if (confirmedOpenAppointments !== undefined) body.confirmedOpenAppointments = confirmedOpenAppointments;
    if (keepEarlierRecords !== undefined) body.keepEarlierRecords = keepEarlierRecords;
    if (nameChanged) body.name = nameClean;
    if (genderChanged) body.gender = gender;
    if (idChanged) body.idValue = idDraft;
    if (roleChanged) body.role = role;
    if (cohortChanged) { body.program = d.cohort.program; body.year = d.cohort.year; body.section = d.cohort.section; }
    if (positionChanged) body.programPosition = d.staff.position;
    if (programChanged) body.program = d.staff.program;
    if (employmentChanged) body.employmentType = d.staff.employment;
    setSaving(true);
    try {
      const res = await authFetch(`${import.meta.env.VITE_API_URL}/api/faculty/users/${user._id}/profile`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (data.code === 'CONFIRM_ROLE_CHANGE') { askRoleChange(data.openAppointments); setSaving(false); return; }
      if (!res.ok) throw responseError(res, data.error || 'Could not save the changes. Please try again.');
      toast({ title: 'Changes saved', description: data.message, status: 'success' });
      onSaved();
      onClose();
    } catch (e: any) {
      toast({ title: 'Could not save', description: friendlyError(e, 'Could not save the changes. Please try again.'), status: 'error' });
      setSaving(false);
    }
  };

  return (
    <>
    <Modal isOpen onClose={onClose} isCentered size="xl" scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent>
        <ModalHeader>Edit {ROLE_TITLE[role] || 'user'} account</ModalHeader>
        <ModalCloseButton />
        <ModalBody pb={6}>
          <SimpleGrid columns={{ base: 1, sm: 2 }} spacing={4} mb={5}>
            <FormControl isRequired isInvalid={isMissing('name')}>
              <FormLabel fontSize="sm">Full name</FormLabel>
              <Input
                value={name}
                onChange={e => setName(e.target.value)}
                onBlur={() => setName(current => normalizePersonName(current))}
                placeholder="First name MI. (optional) Last name"
                maxLength={100}
              />
              <FormHelperText>Names are capitalized automatically; middle names stay as entered.</FormHelperText>
            </FormControl>
            <FormControl>
              <Pick label="Gender (optional)" value={gender === 'Male' || gender === 'Female' ? gender : ''} onChange={setGender} options={GENDER_CHOICES} />
              {legacyGender && <FormHelperText>Currently saved as "{user.gender}". Choose Male or Female to change it.</FormHelperText>}
            </FormControl>
          </SimpleGrid>

          <SimpleGrid columns={{ base: 1, sm: 2 }} spacing={4} mb={5}>
            <FormControl isRequired>
              <Pick label="Role" value={role} onChange={chooseRole} options={ROLE_OPTIONS}
                helper={roleChanged ? "Before the role changes, you see this person's open appointments and confirm." : undefined} />
            </FormControl>
          </SimpleGrid>

          <FormControl isRequired isInvalid={isMissing('id')} mb={5}>
            <FormLabel fontSize="sm">{isStudent ? 'School ID' : 'Employee ID'}</FormLabel>
            <IdTray kind={idKind} value={idDraft} onChange={setIdDraft} />
            {(isMissing('id') || (idChanged && idYearTooNew)) && (
              <Text fontSize="xs" color="red.500" mt={2} textAlign="center">
                {idYearTooNew ? `The ID year must be ${currentIdYear} or earlier.` : `Enter the complete ${isStudent ? 'School ID' : 'Employee ID'}.`}
              </Text>
            )}
          </FormControl>

          {isStudent ? (
            <SimpleGrid columns={{ base: 1, sm: 3 }} spacing={4} mb={5}>
              <FormControl isRequired isInvalid={isMissing('program')}>
                <Pick label="Program" value={d.cohort.program} options={PROGRAMS}
                  onChange={v => setCohort({ program: v, year: '', section: '' })} />
              </FormControl>
              <FormControl isRequired isInvalid={isMissing('year')}>
                <Pick label="Year" value={d.cohort.year} isDisabled={!d.cohort.program}
                  onChange={v => setCohort({ year: v, section: '' })}
                  options={cohortConfig[d.cohort.program] ? Object.keys(cohortConfig[d.cohort.program]).map(y => ({ value: y, label: y })) : []} />
              </FormControl>
              <FormControl isRequired isInvalid={isMissing('section')}>
                <Pick label="Section" value={d.cohort.section} isDisabled={!d.cohort.year} onChange={v => setCohort({ section: v })}
                  options={cohortConfig[d.cohort.program]?.[d.cohort.year] ? cohortConfig[d.cohort.program][d.cohort.year].map(s => ({ value: s, label: s })) : []} />
              </FormControl>
            </SimpleGrid>
          ) : (
            <SimpleGrid columns={{ base: 1, sm: 2 }} spacing={4} mb={5}>
              <FormControl isRequired isInvalid={isMissing('position')}>
                <Pick label="Position" value={d.staff.position} options={POSITION_OPTIONS} onChange={v => setStaff({ position: v })} />
              </FormControl>
              <FormControl isRequired isInvalid={isMissing('program')}>
                <Pick label="Program" value={isHead ? staffProgramOf(d) : d.staff.program} options={PROGRAM_OPTIONS} isDisabled={isHead}
                  onChange={v => setStaff({ program: v })} helper={isHead ? 'Taken from the position.' : undefined} />
              </FormControl>
              {!isDean && (
                <FormControl isRequired isInvalid={isMissing('employment')}>
                  <Pick label="Employment type" value={d.staff.employment} options={EMPLOYMENT_OPTIONS} onChange={v => setStaff({ employment: v })} />
                </FormControl>
              )}
            </SimpleGrid>
          )}

          <Box mb={5}>
            <Row label="School email (not editable)" value={user.email} />
          </Box>

          {tried && missing.length > 0 && (
            <Text fontSize="sm" color="red.500" mb={3} textAlign="right" role="alert">{missingSentence(missing)}</Text>
          )}
          <HStack justify="flex-end" spacing={3}>
            <Button variant="ghost" onClick={onClose} isDisabled={saving}>Cancel</Button>
            <Button colorScheme="blue" onClick={() => save()} isDisabled={!anyChange} isLoading={saving}>Save changes</Button>
          </HStack>
        </ModalBody>
      </ModalContent>
    </Modal>
    <ConfirmAction config={confirmRole} onClose={() => setConfirmRole(null)} />
    </>
  );
}
