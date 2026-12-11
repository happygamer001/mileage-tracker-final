// Consolidated Supervisor Data API Endpoint
// Handles: capacity planning, week at a glance, fleet status, recent entries, PIN check
// Replaces: capacity-data.js, week-at-a-glance.js, fleet-status.js, get-recent-entries.js
//
// DEC 2026 REWRITE — summary of what changed and why:
//   * Week at a Glance: OLD returned { weekRange, drivers } but the screen reads
//     { startDate, endDate, data[] } with per-driver truck, miles by state, fuel cost
//     and a day-by-day breakdown, so the screen was always blank. NEW returns that shape.
//   * Real-Time Operations: OLD returned { activeDrivers } but the screen reads
//     { grouped, summary }, so it was always blank. OLD also only looked at shifts dated
//     "today" in UTC. NEW groups every truck as en route / at job site / available /
//     idle using Central time, and includes open shifts from earlier days.
//   * Capacity Planning: OLD filtered daily reports on the 'Date' column, which the app
//     never fills (it writes 'Report Date'), so concrete yardage was always 0.
//     NEW filters on 'Report Date'.
//   * Edit Entries: OLD returned only the newest 50 rows. NEW pages through all of them.
//   * All views now require the supervisor PIN (when SUPERVISOR_PIN is set), and
//     `view=verify-pin` lets the app check a PIN at login.

const {
  queryAll,
  centralDate,
  centralNowAsUTC,
  setCors,
  supervisorAuthorized,
  rejectUnauthorized
} = require('../lib/notion-helpers');

// Must match TRUCKS in src/App.js. Used so idle trucks still appear on the board.
const FLEET = ['Green Semi', 'Dump Truck (2525)', 'Front Loading (2006)', '2500', '2502', '2503', '2504', '2507'];

module.exports = async (req, res) => {
  setCors(res, 'GET,OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { view } = req.query;

  if (!view) {
    return res.status(400).json({ error: 'Missing view parameter' });
  }

  // NEW: Every supervisor view (and the PIN check itself) requires the PIN.
  if (!supervisorAuthorized(req)) {
    return rejectUnauthorized(res);
  }

  // NEW: Lets the login screen confirm a PIN before opening the supervisor menu.
  if (view === 'verify-pin') {
    return res.status(200).json({ success: true, pinRequired: !!process.env.SUPERVISOR_PIN });
  }

  const notionApiKey = process.env.NOTION_API_KEY;
  const mileageDatabaseId = process.env.NOTION_MILEAGE_DB_ID;
  const fuelDatabaseId = process.env.NOTION_FUEL_DB_ID;
  const dailyReportDatabaseId = process.env.NOTION_DAILY_REPORT_DB_ID;

  if (!notionApiKey) {
    return res.status(500).json({ error: 'Missing NOTION_API_KEY' });
  }
  if (!mileageDatabaseId) {
    return res.status(500).json({ error: 'Missing NOTION_MILEAGE_DB_ID' });
  }

  try {
    switch (view) {
      case 'capacity':
        return await handleCapacityPlanning(req, res, notionApiKey, mileageDatabaseId, dailyReportDatabaseId);
      case 'week-at-a-glance':
        return await handleWeekAtAGlance(req, res, notionApiKey, mileageDatabaseId, fuelDatabaseId);
      case 'fleet-status':
        return await handleFleetStatus(req, res, notionApiKey, mileageDatabaseId);
      case 'recent-entries':
        return await handleRecentEntries(req, res, notionApiKey, mileageDatabaseId, fuelDatabaseId);
      default:
        return res.status(400).json({ error: 'Invalid view parameter' });
    }
  } catch (error) {
    console.error('Supervisor data API error:', error, error.notion || '');
    return res.status(500).json({
      success: false,
      error: 'Server error',
      message: error.message
    });
  }
};

// Small readers so each handler stays short.
const prop = {
  text: (e, name) => e.properties[name]?.rich_text?.[0]?.text?.content || '',
  select: (e, name) => e.properties[name]?.select?.name || '',
  num: (e, name) => (typeof e.properties[name]?.number === 'number' ? e.properties[name].number : null),
  date: (e, name) => e.properties[name]?.date?.start || '',
  status: (e) => e.properties['Status']?.status?.name || ''
};

// Miles for a finished shift, or 0 when it's open or the numbers are missing/backwards.
function shiftMiles(e) {
  const start = prop.num(e, 'Mileage Start');
  const end = prop.num(e, 'Mileage End');
  if (start === null || end === null || end < start) return 0;
  return end - start;
}

function formatDuration(ms) {
  if (!(ms > 0)) return '0m';
  const mins = Math.floor(ms / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ---------------------------------------------------------------------------
// Capacity Planning
// ---------------------------------------------------------------------------
async function handleCapacityPlanning(req, res, apiKey, databaseId, dailyReportDatabaseId) {
  const { startDate, endDate } = req.query;

  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'Missing startDate or endDate parameters' });
  }

  // OLD: single query (first 100 rows). NEW: queryAll reads the whole quarter.
  const shifts = await queryAll(databaseId, apiKey, {
    filter: {
      and: [
        { property: 'Date', date: { on_or_after: startDate } },
        { property: 'Date', date: { on_or_before: endDate } },
        { property: 'Status', status: { equals: 'Done' } }
      ]
    },
    sorts: [{ property: 'Date', direction: 'ascending' }]
  });

  const concreteData = {};
  if (dailyReportDatabaseId) {
    try {
      // OLD: filtered on property 'Date' — always empty, so yardage was always 0.
      // NEW: filters on 'Report Date', the column the batch report actually fills.
      const reports = await queryAll(dailyReportDatabaseId, apiKey, {
        filter: {
          and: [
            { property: 'Report Date', date: { on_or_after: startDate } },
            { property: 'Report Date', date: { on_or_before: endDate } }
          ]
        }
      });
      reports.forEach(entry => {
        const date = prop.date(entry, 'Report Date');
        const yards = prop.num(entry, 'Total Yards Out') || 0;
        if (date) concreteData[date] = (concreteData[date] || 0) + yards;
      });
    } catch (error) {
      console.error('Error fetching concrete data:', error.message);
    }
  }

  const dailyData = {};
  const truckSet = new Set();

  const ensureDay = (date) => {
    if (!dailyData[date]) {
      dailyData[date] = { date, loads: 0, trucks: new Set(), drivers: new Set(), concreteYards: concreteData[date] || 0 };
    }
    return dailyData[date];
  };

  shifts.forEach(entry => {
    const date = prop.date(entry, 'Date');
    if (!date) return;
    const day = ensureDay(date);
    const truck = prop.select(entry, 'Truck Number');
    const driver = prop.select(entry, 'Driver Name');
    day.loads += 1;
    if (truck) { day.trucks.add(truck); truckSet.add(truck); }
    if (driver) day.drivers.add(driver);
  });

  // NEW: Days with a batch report but no logged trips still show their yardage.
  Object.keys(concreteData).forEach(date => ensureDay(date));

  const totalTrucks = truckSet.size || 4;
  const avgLoadsPerTruck = 12.5;
  const maxCapacity = totalTrucks * avgLoadsPerTruck;

  const dailyArray = Object.values(dailyData)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(day => ({
      date: day.date,
      loads: day.loads,
      maxCapacity,
      trucksActive: day.trucks.size,
      utilizationPercent: Math.round((day.loads / maxCapacity) * 100),
      drivers: Array.from(day.drivers),
      concreteYards: day.concreteYards
    }));

  const totalLoads = dailyArray.reduce((sum, d) => sum + d.loads, 0);
  const totalConcreteYards = dailyArray.reduce((sum, d) => sum + d.concreteYards, 0);
  const avgDailyLoads = dailyArray.length ? Math.round(totalLoads / dailyArray.length) : 0;
  const avgDailyYards = dailyArray.length ? Math.round(totalConcreteYards / dailyArray.length) : 0;
  const avgUtilization = dailyArray.length
    ? Math.round(dailyArray.reduce((sum, d) => sum + d.utilizationPercent, 0) / dailyArray.length)
    : 0;
  const peakDay = dailyArray.reduce((max, d) => (d.loads > max.loads ? d : max), { loads: 0 });
  const peakYardsDay = dailyArray.reduce((max, d) => (d.concreteYards > max.concreteYards ? d : max), { concreteYards: 0 });

  const midpoint = Math.floor(dailyArray.length / 2);
  const avg = (arr) => (arr.length ? arr.reduce((s, d) => s + d.loads, 0) / arr.length : 0);
  const firstHalfAvg = avg(dailyArray.slice(0, midpoint));
  const secondHalfAvg = avg(dailyArray.slice(midpoint));
  const trendPercent = firstHalfAvg > 0 ? Math.round(((secondHalfAvg - firstHalfAvg) / firstHalfAvg) * 100) : 0;

  return res.status(200).json({
    success: true,
    dateRange: { start: startDate, end: endDate },
    summary: {
      totalLoads,
      totalConcreteYards,
      avgDailyLoads,
      avgDailyYards,
      avgUtilization,
      peakDay: { date: peakDay.date, loads: peakDay.loads },
      peakYardsDay: { date: peakYardsDay.date, yards: peakYardsDay.concreteYards },
      trendPercent,
      totalTrucks,
      maxCapacity
    },
    dailyData: dailyArray
  });
}

// ---------------------------------------------------------------------------
// Week at a Glance
// ---------------------------------------------------------------------------
async function handleWeekAtAGlance(req, res, apiKey, mileageDbId, fuelDbId) {
  // OLD: last 7 days by UTC date. NEW: last 7 days by Central date (today + 6 prior days).
  const endDate = centralDate(0);
  const startDate = centralDate(6);
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(centralDate(i));

  const shifts = await queryAll(mileageDbId, apiKey, {
    filter: {
      and: [
        { property: 'Date', date: { on_or_after: startDate } },
        { property: 'Date', date: { on_or_before: endDate } },
        { property: 'Status', status: { equals: 'Done' } }
      ]
    },
    sorts: [{ property: 'Date', direction: 'ascending' }]
  });

  let fuel = [];
  if (fuelDbId) {
    try {
      fuel = await queryAll(fuelDbId, apiKey, {
        filter: {
          and: [
            { property: 'Date', date: { on_or_after: startDate } },
            { property: 'Date', date: { on_or_before: endDate } }
          ]
        }
      });
    } catch (error) {
      console.error('Week at a glance: fuel query failed:', error.message);
    }
  }

  const byDriver = {};
  const ensureDriver = (name) => {
    if (!byDriver[name]) {
      const dayMap = {};
      days.forEach(d => { dayMap[d] = { miles: 0, fuelCost: 0 }; });
      byDriver[name] = {
        driver: name,
        truck: '',
        trucks: new Set(),
        totalMiles: 0,
        totalFuelCost: 0,
        nebraskaMiles: 0,
        kansasMiles: 0,
        loads: 0,
        days: dayMap
      };
    }
    return byDriver[name];
  };

  shifts.forEach(e => {
    const name = prop.select(e, 'Driver Name');
    const date = prop.date(e, 'Date');
    if (!name) return;
    const d = ensureDriver(name);
    const miles = shiftMiles(e);
    const state = prop.select(e, 'Current State') || prop.select(e, 'State');
    const truck = prop.select(e, 'Truck Number');
    d.totalMiles += miles;
    d.loads += 1;
    if (state === 'Kansas') d.kansasMiles += miles; else d.nebraskaMiles += miles;
    if (truck) { d.trucks.add(truck); d.truck = truck; }
    if (d.days[date]) d.days[date].miles += miles;
  });

  fuel.forEach(e => {
    const name = prop.select(e, 'Driver Name');
    const date = prop.date(e, 'Date');
    if (!name) return;
    const d = ensureDriver(name);
    const cost = prop.num(e, 'Total Cost') || 0;
    d.totalFuelCost += cost;
    if (!d.truck) d.truck = prop.select(e, 'Truck Number');
    if (d.days[date]) d.days[date].fuelCost += cost;
  });

  const data = Object.values(byDriver)
    .map(d => ({
      ...d,
      // Shows every truck the driver used this week, e.g. "2502, Green Semi".
      truck: d.trucks.size > 1 ? Array.from(d.trucks).join(', ') : (d.truck || '—'),
      trucks: undefined
    }))
    .sort((a, b) => b.totalMiles - a.totalMiles);

  return res.status(200).json({
    success: true,
    startDate,
    endDate,
    data,
    // Kept for anything that still reads the old fields.
    weekRange: { start: startDate, end: endDate }
  });
}

// ---------------------------------------------------------------------------
// Real-Time Operations (fleet status)
// ---------------------------------------------------------------------------
async function handleFleetStatus(req, res, apiKey, databaseId) {
  const today = centralDate(0);
  const now = centralNowAsUTC();

  // OLD: only shifts with Date == today (UTC) AND In progress.
  // NEW: every open shift (any date — a shift left open from yesterday still matters)
  //      plus every shift finished today, so trucks can be shown as available.
  const [openShifts, doneToday] = await Promise.all([
    queryAll(databaseId, apiKey, { filter: { property: 'Status', status: { equals: 'In progress' } } }, 300),
    queryAll(databaseId, apiKey, {
      filter: {
        and: [
          { property: 'Date', date: { equals: today } },
          { property: 'Status', status: { equals: 'Done' } }
        ]
      }
    }, 500)
  ]);

  // Typical delivery length today, for the "Expected back" estimate (default 2 hours).
  const durations = doneToday.map(e => prop.num(e, 'Total Delivery Time (hrs)')).filter(h => h && h > 0 && h < 16);
  const typicalHours = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 2;

  const enRoute = [];
  const atJobSite = [];
  const available = [];
  const busyTrucks = new Set();

  openShifts.forEach(e => {
    const truck = prop.select(e, 'Truck Number') || 'Unknown';
    const startTime = prop.text(e, 'Start Time') || e.created_time;
    const arrival = prop.text(e, 'Job Site Arrival');
    const departure = prop.text(e, 'Job Site Departure');
    const startMs = new Date(startTime).getTime();
    busyTrucks.add(truck);

    // NEW: Ready-made clock labels. The app stores Central time written as UTC, so
    //      formatting in UTC shows the correct Central clock time on any phone.
    const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) : '');
    const card = {
      truck,
      startTimeLabel: clock(startTime),
      driver: prop.select(e, 'Driver Name') || 'Unknown',
      startMileage: prop.num(e, 'Mileage Start') || 0,
      currentState: prop.select(e, 'Current State') || 'Unknown',
      startTime,
      shiftDate: prop.date(e, 'Date'),
      elapsedTime: formatDuration(now.getTime() - startMs),
      expectedReturn: new Date(startMs + typicalHours * 3600000)
        .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
    };

    if (arrival && !departure) {
      atJobSite.push({
        ...card,
        operationalStatus: 'at-job-site',
        jobSiteArrival: arrival,
        jobSiteArrivalLabel: clock(arrival),
        jobSiteTime: formatDuration(now.getTime() - new Date(arrival).getTime())
      });
    } else {
      enRoute.push({ ...card, operationalStatus: 'en-route' });
    }
  });

  // Latest finished shift per truck today, for trucks not currently out.
  const latestDoneByTruck = {};
  doneToday.forEach(e => {
    const truck = prop.select(e, 'Truck Number');
    if (!truck) return;
    const prev = latestDoneByTruck[truck];
    if (!prev || (prop.num(e, 'Mileage End') || 0) > (prop.num(prev, 'Mileage End') || 0)) {
      latestDoneByTruck[truck] = e;
    }
  });
  Object.entries(latestDoneByTruck).forEach(([truck, e]) => {
    if (busyTrucks.has(truck)) return;
    busyTrucks.add(truck);
    available.push({
      truck,
      driver: prop.select(e, 'Driver Name') || 'Unknown',
      startMileage: prop.num(e, 'Mileage Start') || 0,
      endMileage: prop.num(e, 'Mileage End'),
      currentState: prop.select(e, 'State') || prop.select(e, 'Current State') || '',
      operationalStatus: 'available'
    });
  });

  const idle = FLEET.filter(t => !busyTrucks.has(t)).map(truck => ({ truck, operationalStatus: 'idle' }));

  const activeNow = enRoute.length + atJobSite.length;
  const totalTrucks = FLEET.length;

  return res.status(200).json({
    success: true,
    date: today,
    grouped: { enRoute, atJobSite, available, idle },
    summary: {
      activeNow,
      completedToday: doneToday.length,
      utilization: Math.round(((totalTrucks - idle.length) / totalTrucks) * 100),
      totalTrucks
    },
    // Kept for anything that still reads the old fields.
    activeDrivers: [...enRoute, ...atJobSite],
    totalActive: activeNow
  });
}

// ---------------------------------------------------------------------------
// Edit Entries (recent entries)
// ---------------------------------------------------------------------------
async function handleRecentEntries(req, res, apiKey, mileageDatabaseId, fuelDatabaseId) {
  const { type, days } = req.query;

  if (!type) {
    return res.status(400).json({ error: 'Missing type parameter (mileage or fuel)' });
  }

  const daysBack = parseInt(days, 10) || 7;
  const startDate = centralDate(Math.min(daysBack, 36500));
  const databaseId = type === 'mileage' ? mileageDatabaseId : fuelDatabaseId;

  if (!databaseId) {
    return res.status(500).json({ error: `Missing database ID for ${type}` });
  }

  // OLD: page_size 50, no paging — only the newest 50 entries ever appeared.
  // NEW: queryAll reads up to 2000 entries.
  const results = await queryAll(databaseId, apiKey, {
    filter: { property: 'Date', date: { on_or_after: startDate } },
    sorts: [{ property: 'Date', direction: 'descending' }]
  });

  let entries;
  if (type === 'mileage') {
    entries = results.map(e => {
      const mileageEnd = prop.num(e, 'Mileage End');
      return {
        id: e.id,
        driver: prop.select(e, 'Driver Name'),
        truck: prop.select(e, 'Truck Number'),
        date: prop.date(e, 'Date'),
        mileageStart: prop.num(e, 'Mileage Start') || 0,
        mileageEnd: mileageEnd || 0,
        // OLD: end - start even for open shifts, which showed large negative totals.
        // NEW: 0 until the shift has an ending mileage.
        totalMiles: shiftMiles(e),
        state: prop.select(e, 'Current State'),
        status: prop.status(e)
      };
    });
  } else {
    entries = results.map(e => ({
      id: e.id,
      driver: prop.select(e, 'Driver Name'),
      truck: prop.select(e, 'Truck Number'),
      date: prop.date(e, 'Date'),
      gallons: prop.num(e, 'Gallons') || 0,
      cost: prop.num(e, 'Total Cost') || 0,
      location: prop.text(e, 'Location'),
      // NEW: fuel State and odometer. OLD: not returned, so the edit screen showed a blank state.
      state: prop.select(e, 'State'),
      odometer: prop.num(e, 'Odometer Reading')
    }));
  }

  return res.status(200).json({
    success: true,
    type,
    entries,
    count: entries.length
  });
}
