import { formatDisplayDate } from '@/lib/date-format'
import { formatDaysLeft } from '@/lib/dispatcher-format'
import { getDispatcherSettingTaskTypeLabel, getDispatcherTaskCode, getDispatcherTaskTypeLabel } from '@/lib/dispatcher-settings'
import { isLineScopedDispatcherTask, type DispatcherTask } from '@/lib/dispatcher-types'
import {
  LNK_REQUEST_DATE_ORDER_REASON,
  LNK_VIK_DATE_ORDER_REASON,
  LNK_VIK_REQUIRED_REASON,
} from '@/lib/lnk-chronology-checks'
import { PSTO_REQUEST_DATE_ORDER_REASON } from '@/lib/psto-chronology-checks'
import {
  CONTROL_HISTORY_REASON,
  JOINT_CORE_DATA_REASON,
  TECHNOLOGY_CARD_REASON,
} from '@/lib/dispatcher-check-reasons'
import {
  UNOFFICIAL_REJECTED_WITH_COIL_REASON,
} from '@/lib/report-config'
import type { WeldInput } from '@/lib/weld-fields'
import { getConfiguredJointChainSuffix, getSystemIndexSummaryText } from '@/lib/system-index-settings'
import {
  formatWelderStampCompactLabel,
  formatWelderStampDate,
  formatWelderStampFieldKeysInText,
  formatWelderStampTaskLabel,
} from '@/lib/welder-stamp-format'

export function getRepeatedJointTaskTitle(task: DispatcherTask) {
  if (task.kind === 'welder-stamp-expiry') {
    const permitName = task.permitKind === 'dls' ? 'ДЛС' : 'НАКС'
    return {
      joint: formatWelderStampCompactLabel(task),
      type: task.expired ? `${permitName} просрочен` : `Срок ${permitName} заканчивается`,
    }
  }
  if (task.kind === 'create') {
    return {
      joint: task.sourceJoint,
      type: isUnofficialDispatcherJoint(task.row) ? 'Создать официальный стык после неофициального' : 'Создать повторный стык',
    }
  }
  if (task.kind === 'coil') return { joint: task.sourceJoint, type: 'Создать катушку' }
  if (task.kind === 'delete') return { joint: task.targetJoint, type: 'Удалить лишний повторный стык' }
  if (task.kind === 'rename') return { joint: task.currentJoint, type: 'Переименовать повторный стык' }
  if (task.kind === 'duplicate-check') return { joint: task.sourceJoint, type: 'Возможный дубль' }
  if (task.kind === 'line-consistency') {
    const joint = isLineScopedDispatcherTask(task) ? task.line : String(task.row.joint || `ID ${task.row.id}`)
    return { joint, type: task.title }
  }
  if (task.kind === 'percentage-line-control') return { joint: task.line, type: task.title }
  if (task.systemWarningCode === 'СП-09') return { joint: task.sourceJoint, type: 'Проверить физическую цепочку' }
  if (task.systemWarningCode === 'СП-07') return { joint: task.sourceJoint, type: 'Допустимые результаты ЛНК' }
  if (task.systemWarningCode === 'СП-06') {
    return { joint: task.sourceJoint, type: 'Подтвердить предыдущие этапы контроля' }
  }

  const reason = task.reason ?? ''
  if (task.systemWarningCode === 'СП-10' && reason === PSTO_REQUEST_DATE_ORDER_REASON) {
    return { joint: task.sourceJoint, type: 'Проверить основание повторной ПСТО' }
  }
  if (task.systemWarningCode === 'СП-04' && reason === JOINT_CORE_DATA_REASON) {
    return { joint: task.sourceJoint, type: 'Проверить даты стыка' }
  }
  if (reason === TECHNOLOGY_CARD_REASON) return { joint: task.sourceJoint, type: getDispatcherSettingTaskTypeLabel('check-technology-card') }
  if (reason === LNK_REQUEST_DATE_ORDER_REASON) return { joint: task.sourceJoint, type: 'Проверить документы и даты ЛНК' }
  if (reason === LNK_VIK_DATE_ORDER_REASON) return { joint: task.sourceJoint, type: 'Проверить порядок НК' }
  if (reason === LNK_VIK_REQUIRED_REASON) return { joint: task.sourceJoint, type: getDispatcherSettingTaskTypeLabel('check-lnk-vik-required') }
  if (reason === PSTO_REQUEST_DATE_ORDER_REASON) return { joint: task.sourceJoint, type: 'Проверить даты ПСТО/ТВМТ' }
  if (reason === JOINT_CORE_DATA_REASON) return { joint: task.sourceJoint, type: 'Проверить основные данные стыка' }
  if (reason === CONTROL_HISTORY_REASON) return { joint: task.sourceJoint, type: 'Проверить историю контроля' }
  if (reason === 'есть продолжение после годного') return { joint: task.sourceJoint, type: 'Проверить продолжение после годного стыка' }
  if (reason === 'есть лишняя ветка после годного') return { joint: task.sourceJoint, type: 'Лишняя ветка после годного' }
  if (reason === UNOFFICIAL_REJECTED_WITH_COIL_REASON) return { joint: task.sourceJoint, type: 'Проверить катушку после смены официальности' }
  if (reason === 'повторный стык уже заварен' || reason === 'повторный стык содержит данные') {
    return { joint: task.sourceJoint, type: 'Проверить цепочку вместо удаления' }
  }
  if (reason === 'исходный стык больше не требует повтора') {
    return { joint: task.sourceJoint, type: 'Создание повторного стыка не требуется' }
  }
  if (reason === 'повторный стык не актуален' || reason === 'лишний по текущим правилам') {
    return { joint: task.sourceJoint, type: 'Повторный стык не по правилу' }
  }
  const type = reason ? reason[0].toLocaleUpperCase('ru') + reason.slice(1)
    : task.systemWarningCode ? getDispatcherTaskTypeLabel(task) : 'Проверить данные стыка'
  return { joint: task.sourceJoint, type }
}

export function getRepeatedJointTaskDetails(task: DispatcherTask) {
  if (task.kind === 'welder-stamp-expiry') {
    const validTo = formatWelderStampDate(task.validTo)
    const stampLabel = formatWelderStampTaskLabel(task)
    const permitName = task.permitKind === 'dls' ? 'ДЛС' : 'НАКС'
    if (task.expired) {
      return `${stampLabel}: ${permitName} просрочен, срок действия закончился ${validTo}. Актуализируйте срок, продлите допуск или замените клеймо в новых работах.`
    }
    return `${stampLabel}: срок ${permitName} заканчивается ${validTo}. До окончания осталось ${formatDaysLeft(task.daysLeft)}. Проверьте, нужно ли продлить срок или подготовить замену.`
  }
  if (task.kind === 'create') {
    const dateText = formatDisplayDate(task.row.weldDate) || '-'
    const officialityText = isUnofficialDispatcherJoint(task.row) ? 'неофициальный' : 'официальный'
    const ruleText = isUnofficialDispatcherJoint(task.row)
      ? `Так как исходный стык неофициальный, следующий стык создается с тем же номером без системного индекса ${getSystemIndexSummaryText()}.`
      : `Так как исходный стык официальный, следующий стык создается по правилу цепочки с системным индексом ${getConfiguredJointChainSuffix('R')} или ${getConfiguredJointChainSuffix('W')}.`
    return `Стык ${task.sourceJoint} (${officialityText}) получил негодный результат ${task.methodCode} - ${task.result}${dateText !== '-' ? `, дата сварки ${dateText}` : ''}. ${ruleText} По правилам цепочки нужен следующий стык ${task.targetJoint}, но диспетчер не нашел его в журнале. Создание выполняется только после подтверждения.`
  }
  if (task.kind === 'coil') {
    const dateText = formatDisplayDate(task.row.weldDate) || '-'
    if (task.transitionMode === 'early-decision') {
      return `По стыку ${task.sourceJoint} принято решение о досрочной врезке катушки после результата ${task.methodCode} - ${task.result}${dateText !== '-' ? `, дата сварки ${dateText}` : ''}. Нужно восстановить отсутствующую часть пары: ${task.targetJoints.join(' и ')}.`
    }
    return `По стыку ${task.sourceJoint} достигнут лимит негодных официальных результатов: текущий результат ${task.methodCode} - ${task.result}${dateText !== '-' ? `, дата сварки ${dateText}` : ''}. Вместо очередного повторного стыка требуется катушка: ${task.targetJoints.join(' и ')}.`
  }
  if (task.kind === 'delete') {
    return `Стык ${task.targetJoint} выглядит лишним для текущего состояния цепочки ${task.sourceJoint}. Причина: ${task.reason}. Дата сварки у него не заполнена, поэтому диспетчер может удалить его после подтверждения. Если есть сомнения, сначала открой цепочку.`
  }
  if (task.kind === 'rename') {
    if (task.key.startsWith('rename-orphan-good:')) {
      return `Стык ${task.currentJoint} находится в цепочке, но исходный или предыдущий стык ${task.targetJoint} не найден в журнале. Так как ${task.currentJoint} уже годен, диспетчер предлагает переименовать его в ${task.targetJoint} и сделать актуальным финалом цепочки.`
    }
    const continuationText = task.changes.length > 1
      ? ` Вместе с ним будут последовательно переименованы еще ${task.changes.length - 1} стыка: ${task.changes.slice(1).map((change) => `${change.currentJoint} -> ${change.targetJoint}`).join(', ')}.`
      : ''
    return `Стык ${task.currentJoint} больше не соответствует правилам именования этой цепочки. По текущей официальности и результатам контроля ожидается имя ${task.targetJoint}.${continuationText} Система повторно проходит фактические результаты от измененного звена: порядок R/W отражает их историю, а номера каждого вида считаются заново. Данные и документы остаются у тех же записей.`
  }
  if (task.kind === 'duplicate-check') {
    return `В журнале найдено несколько официальных записей с одинаковыми проектом, шифром, линией и номером стыка ${task.sourceJoint}. Спул при этой проверке не учитывается. Проверьте, есть ли среди записей лишний дубль.`
  }
  if (task.kind === 'line-consistency') return task.details
  if (task.kind === 'percentage-line-control') return task.details

  if (task.details) return formatDispatcherTaskText(task.details)

  const reason = task.reason
  if (reason === 'проверить даты сварки') {
    return `В цепочке ${task.baseJoint} обнаружена дата сварки, которая нарушает последовательность системных шагов ${getSystemIndexSummaryText()}. Проверь даты сварки у повторных стыков.`
  }
  if (reason === 'проверить клеймо') {
    return `В стыке ${task.sourceJoint} найдено несоответствие официального клейма. Проверь реестр клейм, НАКС, ДЛС, историю отстранений, дату сварки, способ сварки, группу материалов, D1/D2 или T1/T2.`
  }
  if (reason === UNOFFICIAL_REJECTED_WITH_COIL_REASON) {
    return `В цепочке ${task.baseJoint} изменилась официальность стыка, из-за чего катушка или ветка может стать лишней либо требовать подтверждения. Проверь цепочку перед дальнейшими действиями.`
  }
  if (reason === 'есть продолжение после годного') {
    return `После годного официального стыка в цепочке ${task.baseJoint} найдено продолжение с более поздней датой сварки. Проверь, не остались ли лишние стыки после финального годного.`
  }
  if (reason === 'есть лишняя ветка после годного') {
    return `В цепочке ${task.baseJoint} есть ветка, которая выглядит лишней после уже полученного годного официального стыка. Открой цепочку и проверь, какие стыки нужно оставить.`
  }
  if (reason === 'несколько годных финалов') {
    return `В цепочке ${task.baseJoint} найдено несколько годных официальных финалов. Нужно проверить, какой стык является актуальным завершением цепочки.`
  }
  if (reason === 'годный стык неофициальный') {
    return `Стык ${task.sourceJoint} имеет годный результат, но отмечен как неофициальный. Итогом цепочки должен быть годный официальный стык, поэтому диспетчер просит проверить цепочку.`
  }
  if (reason === 'проверить целостность цепочки') {
    return `В цепочке ${task.baseJoint} найден повторный стык без исходного или промежуточного стыка. Проверь, не был ли удален базовый или предыдущий шаг цепочки.`
  }
  if (reason === 'проверить целостность катушки') {
    return `В цепочке ${task.baseJoint} найдено нарушение по катушке ${getConfiguredJointChainSuffix('Y')}. Проверь, есть ли оба стыка катушки и был ли уже получен негодный результат на стыке, который должен был породить катушку.`
  }
  return `Стык ${task.sourceJoint}. ${getRepeatedJointTaskTitle(task).type}.`
}

export function getRepeatedJointTaskDetailsHeading(task: DispatcherTask) {
  return `${getRepeatedJointTaskDetailsHeadingText(task)} (${getDispatcherTaskCode(task)})`
}

function getRepeatedJointTaskDetailsHeadingText(task: DispatcherTask) {
  if (task.kind === 'welder-stamp-expiry') {
    const permitName = task.permitKind === 'dls' ? 'ДЛС' : 'НАКС'
    return `${formatWelderStampTaskLabel(task)} · срок ${permitName} до ${formatWelderStampDate(task.validTo)}`
  }
  if (task.kind === 'create') return `${formatRepeatedJointTaskHeadingJoint(task.sourceJoint, task.row)} → ${task.targetJoint} · ${task.methodCode} - ${task.result}`
  if (task.kind === 'coil') return `${formatRepeatedJointTaskHeadingJoint(task.sourceJoint, task.row)} · ${task.methodCode} - ${task.result} · катушка ${task.targetJoints.join(' + ')}`
  if (task.kind === 'delete') {
    return `${formatRepeatedJointTaskHeadingJoint(task.sourceJoint, task.sourceRow)} · ${task.reason} · удалить ${formatRepeatedJointTaskHeadingJoint(task.targetJoint, task.row)}`
  }
  if (task.kind === 'rename') {
    const continuationText = task.changes.length > 1 ? ` · всего переименований: ${task.changes.length}` : ''
    return `${formatRepeatedJointTaskHeadingJoint(task.currentJoint, task.row)} → ${task.targetJoint}${continuationText}`
  }
  if (task.kind === 'duplicate-check') return `${task.sourceJoint} · совпадающих записей: ${task.count}`
  if (task.kind === 'line-consistency') return `${getRepeatedJointTaskTitle(task).joint} · ${task.title}`
  if (task.kind === 'percentage-line-control') return `${task.line}${task.stamp ? ` · клеймо ${task.stamp}` : ''} · ${task.title}`
  return formatDispatcherTaskText(`${formatRepeatedJointTaskHeadingJoint(task.sourceJoint, task.row)} · ${getRepeatedJointTaskTitle(task).type}`)
}

function formatRepeatedJointTaskHeadingJoint(joint: string, row: WeldInput) {
  return isUnofficialDispatcherJoint(row) ? `${joint} · неофициальный` : joint
}

function formatDispatcherTaskText(value: string) {
  return formatWelderStampFieldKeysInText(value)
}

function isUnofficialDispatcherJoint(row: WeldInput) {
  return String(row.officiality ?? '').trim().toLowerCase() === 'неофициальный'
}
