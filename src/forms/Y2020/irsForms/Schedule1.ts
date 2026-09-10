import F1040Attachment from './F1040Attachment'
import { FormTag } from 'ustaxes/core/irsForms/Form'
import ScheduleE from './ScheduleE'
import { sumFields } from 'ustaxes/core/irsForms/util'
import F1040 from './F1040'
import { Field } from 'ustaxes/core/pdfFiller'

export default class Schedule1 extends F1040Attachment {
  tag: FormTag = 'f1040s1'
  sequenceIndex = 1
  scheduleE?: ScheduleE
  otherIncomeStrings: Set<string>

  constructor(f1040: F1040) {
    super(f1040)
    this.otherIncomeStrings = new Set<string>()
  }

  // oracle-harness patch (09-09): attachment never keyed on
  // unemployment income, so a UI-only Schedule 1 was silently
  // dropped from the assembled return.
  isNeeded = (): boolean =>
    (this.f1040.info.otherIncome?.unemploymentCompensation ?? 0) > 0 ||
    this.f1040.studentLoanInterestWorksheet !== undefined &&
    this.f1040.studentLoanInterestWorksheet.notMFS() &&
    this.f1040.studentLoanInterestWorksheet.isNotDependent()

  l1 = (): number | undefined => undefined
  l2a = (): number | undefined => undefined
  l2b = (): number | undefined => undefined
  l3 = (): number | undefined => undefined
  l4 = (): number | undefined => undefined
  // oracle-harness patch: this class's own `scheduleE` was declared but
  // never assigned (the declared-never-instantiated class again, on
  // Schedule 1) — rental income computed on the F1040's ScheduleE and
  // never reached Schedule 1 line 5
  l5 = (): number | undefined => this.f1040.scheduleE.l41()
  l6 = (): number | undefined => undefined
  // oracle-harness patch (09-09 interview-audit sitting): l7 stub wired
  // to the data model's field, same as Y2025.
  l7 = (): number | undefined =>
    this.f1040.info.otherIncome?.unemploymentCompensation
  // ARPA §9042 unemployment compensation exclusion (TY2020 only) —
  // v1 household cap min(UI, $10,200); MAGI-without-UI < $150,000
  // cliff, all statuses. MAGI is the component sum both
  // implementations share (wages + interest + dividends + IRA/pension
  // taxable + cap gains + Sch C/E); 6b and misc other income are
  // deliberately omitted on BOTH sides — the knife-edge is noted in
  // the registry. Per-spouse split unavailable in the household fold;
  // a dual-recipient MFJ persona is the ratchet target.
  uceExclusion = (): number => {
    const ui = this.l7() ?? 0
    if (ui <= 0) return 0
    const magi = sumFields([
      this.f1040.l1(),
      this.f1040.l2b(),
      this.f1040.l3b(),
      this.f1040.l4b(),
      this.f1040.l5b(),
      this.f1040.l7(),
      this.l3(),
      this.l5()
    ])
    if (magi >= 150000) return 0
    return -Math.min(ui, 10200)
  }
  l8 = (): number => {
    if (
      this.f1040.f8889.isNeeded() ||
      (this.f1040.f8889Spouse?.isNeeded() ?? false)
    ) {
      this.otherIncomeStrings.add('HSA')
    }
    return sumFields([
      this.f1040.f8889.l16(),
      this.f1040.f8889.l20(),
      this.f1040.f8889Spouse?.l16(),
      this.f1040.f8889Spouse?.l20(),
      this.uceExclusion()
    ])
  }
  l9 = (): number =>
    sumFields([
      this.l1(),
      this.l2a(),
      this.l3(),
      this.l4(),
      this.l5(),
      this.l6(),
      this.l7(),
      this.l8()
    ])

  l10 = (): number | undefined => undefined
  l11 = (): number | undefined => undefined
  l12 = (): number | undefined =>
    sumFields([this.f1040.f8889.l13(), this.f1040.f8889Spouse?.l13()])
  l13 = (): number | undefined => undefined
  l14 = (): number | undefined => undefined
  l15 = (): number | undefined => undefined
  l16 = (): number | undefined => undefined
  l17 = (): number | undefined => undefined
  l18 = (): number | undefined => undefined
  l19 = (): number | undefined => undefined
  l20 = (): number | undefined => this.f1040.studentLoanInterestWorksheet?.l9()
  l21 = (): number | undefined => undefined
  // TO DO: Write in Deductions
  l22writeIn = (): number | undefined => undefined

  // TODO: adjustments to income
  l22 = (): number | undefined =>
    sumFields([
      this.l10(),
      this.l11(),
      this.l12(),
      this.l13(),
      this.l14(),
      this.l15(),
      this.l16(),
      this.l17(),
      this.l18(),
      this.l19(),
      this.l20(),
      this.l21(),
      this.l22writeIn()
    ])

  fields = (): Field[] => [
    this.f1040.namesString(),
    this.f1040.info.taxPayer.primaryPerson.ssid,
    this.l1(),
    this.l2a(),
    this.l2b(),
    this.l3(),
    this.l4(),
    this.l5(),
    this.l6(),
    this.l7(),
    Array.from(this.otherIncomeStrings).join(' '), // Other income type textbox
    undefined, // Other income type 2
    this.l8(),
    this.l9(),
    this.l10(),
    this.l11(),
    this.l12(),
    this.l13(),
    this.l14(),
    this.l15(),
    this.l16(),
    this.l17(),
    this.l18(),
    undefined, // Alimony Recipient SSN
    undefined, // Date of Divorce/Seperation
    this.l19(),
    this.l20(),
    this.l21(),
    this.l22()
  ]
}
