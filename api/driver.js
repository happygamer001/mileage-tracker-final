// Consolidated Driver API Endpoint
// Handles: mileage (start/complete), fuel submission, incomplete checks, daily trips
// Replaces: mileage.js, fuel.js, get-incomplete-mileage.js, get-daily-trips.js

// NEW (Dec 2026): shared helpers — paging, Central dates, name cleanup.
const { notion, queryAll, normalizeName } = require('../lib/notion-helpers');

// NEW (Dec 2026): Largest believable mileage for one shift segment.
// WHY: A shift went through showing 460,113 miles because the app only warned.
//      The server now refuses anything above this; a supervisor can still fix
//      genuine odd cases through Edit Entries.
const MAX_SHIFT_MILES = 1000;

module.exports = async (req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { action } = req.method === 'GET' ? req.query : req.body;

  if (!action) {
    return res.status(400).json({ error: 'Missing action parameter' });
  }

  const notionApiKey = process.env.NOTION_API_KEY;
  const mileageDatabaseId = process.env.NOTION_MILEAGE_DB_ID;
  const fuelDatabaseId = process.env.NOTION_FUEL_DB_ID;

  if (!notionApiKey) {
    return res.status(500).json({ error: 'Missing NOTION_API_KEY' });
  }

  try {
    switch (action) {
      case 'start-mileage':
        return await handleStartMileage(req, res, notionApiKey, mileageDatabaseId);
      
      case 'complete-mileage':
        return await handleCompleteMileage(req, res, notionApiKey, mileageDatabaseId);
      
      case 'cross-state':
        return await handleCrossState(req, res, notionApiKey, mileageDatabaseId);
      
      case 'submit-fuel':
        return await handleSubmitFuel(req, res, notionApiKey, fuelDatabaseId);
      
      case 'check-incomplete':
        return await handleCheckIncomplete(req, res, notionApiKey, mileageDatabaseId);
      
      case 'get-daily-trips':
        return await handleGetDailyTrips(req, res, notionApiKey, mileageDatabaseId);
      
      // NEW: Fetches the most recent completed ending mileage for a truck
      // Used to pre-populate starting mileage on new shifts
      // Queries by truck only (not driver) since the odometer lives on the truck
      case 'get-last-mileage':
        return await handleGetLastMileage(req, res, notionApiKey, mileageDatabaseId);

      // NEW (Dec 2026): Saves job-site arrival/departure the moment the driver taps the button.
      // OLD: These times were held on the phone and only saved when the shift closed,
      //      so Real-Time Operations could never show a truck as "At Job Site".
      case 'job-site':
        return await handleJobSite(req, res, notionApiKey);

      default:
        return res.status(400).json({ error: 'Invalid action' });
    }
  } catch (error) {
    console.error('Driver API error:', error);
    return res.status(500).json({ 
      success: false, 
      error: 'Server error',
      message: error.message 
    });
  }
};

// Helper: Start Mileage
async function handleStartMileage(req, res, apiKey, databaseId) {
  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const { truckNumber, startMileage, currentState, date, startTime } = req.body;
    // OLD: driverName was saved exactly as typed.
    // NEW: Cleaned up with normalizeName ("  matt " -> "Matt").
    // WHY: Differently typed names created separate drivers, and the driver could no
    //      longer find their own open shift to close it.
    const driverName = normalizeName(req.body.driverName);

    if (!driverName || !truckNumber || !startMileage || !currentState || !date) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    if (!databaseId) {
      return res.status(500).json({ error: 'Missing NOTION_MILEAGE_DB_ID configuration' });
    }

    // OLD: No check — a double tap (or a second phone) created two open shifts.
    //      Matt has two shifts started within one second on 10/22.
    // NEW: Refuse to start a shift if this driver already has one open on ANY truck,
    //      and tell the app which shift it is so the driver can close it first.
    const existing = await notion(`databases/${databaseId}/query`, 'POST', apiKey, {
      filter: {
        and: [
          { property: 'Driver Name', select: { equals: driverName } },
          { property: 'Status', status: { equals: 'In progress' } }
        ]
      },
      page_size: 1
    });
    if (existing.ok && existing.data.results.length > 0) {
      const open = existing.data.results[0];
      return res.status(409).json({
        success: false,
        error: 'Shift already open',
        details: `You already have an open shift on ${open.properties['Truck Number']?.select?.name || 'another truck'} from ${open.properties['Date']?.date?.start || 'an earlier day'}. Close it before starting a new one.`,
        openShift: {
          pageId: open.id,
          truck: open.properties['Truck Number']?.select?.name || '',
          date: open.properties['Date']?.date?.start || '',
          startMileage: open.properties['Mileage Start']?.number || 0,
          currentState: open.properties['Current State']?.select?.name || ''
        }
      });
    }

    const properties = {
      'Driver Name': { select: { name: driverName } },
      'Truck Number': { select: { name: truckNumber } },
      'Mileage Start': { number: parseFloat(startMileage) },
      'Current State': { select: { name: currentState } },
      'Date': { date: { start: date } },
      'Status': { status: { name: 'In progress' } }
    };

    if (startTime) {
      properties['Start Time'] = { rich_text: [{ text: { content: startTime } }] };
    }

    const response = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28'
      },
      body: JSON.stringify({
        parent: { database_id: databaseId },
        properties: properties
      })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('Notion API error (start-mileage):', JSON.stringify(data, null, 2));
      return res.status(500).json({ 
        success: false, 
        error: 'Failed to create entry',
        details: data.message || 'Unknown error'
      });
    }

    return res.status(200).json({ 
      success: true, 
      pageId: data.id,
      message: 'Mileage entry started successfully'
    });
  } catch (error) {
    console.error('Error in handleStartMileage:', error);
    return res.status(500).json({ 
      success: false, 
      error: 'Server error',
      message: error.message 
    });
  }
}

// Helper: Complete Mileage
async function handleCompleteMileage(req, res, apiKey, databaseId) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { 
    pageId, 
    endMileage, 
    endState, 
    endTime,
    jobSiteArrivalTime,
    jobSiteDepartureTime,
    totalDeliveryTime,
    totalJobSiteTime
  } = req.body;

  if (!pageId || !endMileage || !endState) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  // OLD: Any ending mileage was accepted; the app only showed a warning.
  // NEW: Reads the shift's starting mileage and rejects an ending mileage that is
  //      lower than the start or more than MAX_SHIFT_MILES above it.
  // WHY: Stops typos like the 460,113-mile shift from reaching the IFTA numbers.
  const page = await notion(`pages/${pageId}`, 'GET', apiKey);
  if (!page.ok) {
    return res.status(404).json({ success: false, error: 'Shift not found', details: 'This shift may have been deleted. Go back and check again.' });
  }
  const start = page.data.properties['Mileage Start']?.number;
  const end = parseFloat(endMileage);
  if (typeof start === 'number') {
    if (end < start) {
      return res.status(400).json({ success: false, error: 'Ending mileage is lower than starting mileage', details: `This shift started at ${start}.` });
    }
    if (end - start > MAX_SHIFT_MILES) {
      return res.status(400).json({ success: false, error: 'Mileage too high', details: `That is ${(end - start).toFixed(1)} miles for one shift. Check the odometer, or ask a supervisor to correct the starting mileage.` });
    }
  }

  const properties = {
    'Mileage End': { number: end },
    'State': { select: { name: endState } },
    'Status': { status: { name: 'Done' } }
  };

  // OLD: endTime was sent by the app but never saved.
  // NEW: Saved to the new "End Time" text column (added to Notion Dec 2026).
  if (endTime) {
    properties['End Time'] = { rich_text: [{ text: { content: endTime } }] };
  }

  if (jobSiteArrivalTime) {
    properties['Job Site Arrival'] = { rich_text: [{ text: { content: jobSiteArrivalTime } }] };
  }
  if (jobSiteDepartureTime) {
    properties['Job Site Departure'] = { rich_text: [{ text: { content: jobSiteDepartureTime } }] };
  }
  // OLD: if (totalDeliveryTime) — the app sent NaN because it never had a start time.
  // NEW: Only saves a real, non-negative number.
  if (totalDeliveryTime !== undefined && totalDeliveryTime !== null && !isNaN(parseFloat(totalDeliveryTime)) && parseFloat(totalDeliveryTime) >= 0) {
    properties['Total Delivery Time (hrs)'] = { number: parseFloat(totalDeliveryTime) };
  }
  if (totalJobSiteTime) {
    properties['Total Job Site Time (hrs)'] = { number: parseFloat(totalJobSiteTime) };
  }

  const response = await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
    method: 'PATCH',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    body: JSON.stringify({ properties })
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('Notion API error:', data);
    return res.status(500).json({ success: false, error: 'Failed to complete entry' });
  }

  return res.status(200).json({ 
    success: true,
    message: 'Mileage entry completed successfully'
  });
}

// Helper: Cross State Line
async function handleCrossState(req, res, apiKey, databaseId) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { pageId, crossedState, crossTime } = req.body;

  if (!pageId || !crossedState) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const properties = {
    'Crossed State Line': { checkbox: true },
    'State at Crossing': { select: { name: crossedState } }
  };

  if (crossTime) {
    properties['Cross Time'] = { rich_text: [{ text: { content: crossTime } }] };
  }

  const response = await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
    method: 'PATCH',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    body: JSON.stringify({ properties })
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('Notion API error:', data);
    return res.status(500).json({ success: false, error: 'Failed to update state crossing' });
  }

  return res.status(200).json({ 
    success: true,
    message: 'State crossing recorded successfully'
  });
}

// Helper: Submit Fuel
async function handleSubmitFuel(req, res, apiKey, databaseId) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // OLD: const { driverName, truckNumber, gallons, date, location, odometer } = req.body;
  // NEW: Also reads `state` and `cost` from the request.
  // WHY: The app showed drivers State and Total Cost fields, but this endpoint never read
  //      them, so they were silently thrown away and the Notion State / Total Cost columns
  //      stayed blank. State is required for IFTA quarterly fuel-by-state reporting.
  const { truckNumber, gallons, date, location, odometer, state, cost, receiptPhoto } = req.body;
  // OLD: driverName saved exactly as typed. NEW: normalizeName (see start-mileage).
  const driverName = normalizeName(req.body.driverName);

  if (!driverName || !truckNumber || !gallons || !date) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const properties = {
    'Driver Name': { select: { name: driverName } },
    'Truck Number': { select: { name: truckNumber } },
    'Gallons': { number: parseFloat(gallons) },
    'Date': { date: { start: date } }
  };

  if (location) {
    properties['Location'] = { rich_text: [{ text: { content: location } }] };
  }

  // OLD: State was never written to the Notion Fuel Tracking database.
  // NEW: Writes the driver's selected state to the 'State' select column.
  // WHY: Fuel-by-state is required for IFTA; blank State rows forced manual cleanup.
  //      Only 'Nebraska' / 'Kansas' are accepted so a bad value can't create a stray
  //      select option in Notion (and must match the STATES list in App.js).
  const ALLOWED_STATES = ['Nebraska', 'Kansas'];
  if (state && ALLOWED_STATES.includes(state)) {
    properties['State'] = { select: { name: state } };
  }

  // OLD: Total Cost was never written to the Notion Fuel Tracking database.
  // NEW: Writes the cost the driver typed to the 'Total Cost' number column.
  // WHY: Green Semi drivers enter cost for outside fuel purchases; the Price Per Gallon
  //      formula in Notion depends on it and was always empty.
  const parsedCost = parseFloat(cost);
  if (cost !== null && cost !== undefined && cost !== '' && !isNaN(parsedCost)) {
    properties['Total Cost'] = { number: parsedCost };
  }

  // NEW: Write odometer reading to Notion fuel database
  // OLD: Odometer was not recorded with fuel entries
  // NEW: Pre-populated from active shift start mileage so drivers don't have to recall it
  // NOTE: Ensure your Notion fuel database has a Number column named exactly 'Odometer Reading'
  // OLD: `!isNaN(odometer)` let an empty string through as 0 in some paths.
  // NEW: Requires a real positive number before saving.
  if (odometer !== null && odometer !== undefined && odometer !== '' && !isNaN(parseFloat(odometer)) && parseFloat(odometer) > 0) {
    properties['Odometer Reading'] = { number: parseFloat(odometer) };
  }

  // OLD: The receipt photo was never sent by the app, and the old "Receipt Photo"
  //      column is plain text, which can't hold an image.
  // NEW: The app shrinks the photo and sends it here; we upload it to Notion and
  //      attach it to the new "Receipt Image" files column (added Dec 2026).
  // WHY: Receipts back up Green Semi fuel purchases. If the upload fails, the fuel
  //      entry is still saved and the app tells the driver the photo didn't attach.
  let receiptSaved = null;
  if (receiptPhoto) {
    try {
      const fileUploadId = await uploadReceipt(receiptPhoto, apiKey, `receipt-${date}-${truckNumber}.jpg`);
      properties['Receipt Image'] = {
        files: [{ type: 'file_upload', file_upload: { id: fileUploadId }, name: `receipt-${date}.jpg` }]
      };
      receiptSaved = true;
    } catch (uploadError) {
      console.error('Receipt upload failed:', uploadError.message);
      receiptSaved = false;
    }
  }

  const response = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    body: JSON.stringify({
      parent: { database_id: databaseId },
      properties: properties
    })
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('Notion API error:', data);
    return res.status(500).json({ success: false, error: 'Failed to create fuel entry' });
  }

  return res.status(200).json({
    success: true,
    message: 'Fuel entry submitted successfully',
    // NEW: true/false when a photo was sent, null when none was sent.
    receiptSaved
  });
}

// NEW (Dec 2026): Uploads a base64 data-URL image to Notion and returns the upload id.
// Uses Notion's File Upload API: create an upload, then send the bytes.
async function uploadReceipt(dataUrl, apiKey, filename) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl);
  if (!match) throw new Error('Receipt photo is not a valid image');
  const contentType = match[1];
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > 4 * 1024 * 1024) throw new Error('Receipt photo is too large');

  const created = await notion('file_uploads', 'POST', apiKey, { filename, content_type: contentType });
  if (!created.ok) throw new Error(created.data.message || 'Could not start upload');

  const form = new FormData();
  form.append('file', new Blob([bytes], { type: contentType }), filename);
  const sent = await fetch(`https://api.notion.com/v1/file_uploads/${created.data.id}/send`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Notion-Version': '2022-06-28' },
    body: form
  });
  if (!sent.ok) {
    const err = await sent.json().catch(() => ({}));
    throw new Error(err.message || 'Could not send photo');
  }
  return created.data.id;
}

// NEW (Dec 2026): Writes job-site arrival or departure to the open shift right away.
async function handleJobSite(req, res, apiKey) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const { pageId, arrivalTime, departureTime } = req.body;
  if (!pageId || (!arrivalTime && !departureTime)) {
    return res.status(400).json({ error: 'Missing pageId or time' });
  }
  const properties = {};
  if (arrivalTime) properties['Job Site Arrival'] = { rich_text: [{ text: { content: arrivalTime } }] };
  if (departureTime) properties['Job Site Departure'] = { rich_text: [{ text: { content: departureTime } }] };
  const result = await notion(`pages/${pageId}`, 'PATCH', apiKey, { properties });
  if (!result.ok) {
    console.error('Notion API error (job-site):', result.data);
    return res.status(500).json({ success: false, error: 'Failed to save job site time' });
  }
  return res.status(200).json({ success: true });
}

// Helper: Check Incomplete Mileage
async function handleCheckIncomplete(req, res, apiKey, databaseId) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { truck } = req.query;
  // OLD: driver name used exactly as typed. NEW: cleaned with normalizeName so it
  //      matches how start-mileage now saves it.
  const driver = normalizeName(req.query.driver);

  if (!driver || !truck) {
    return res.status(400).json({ error: 'Missing driver or truck parameter' });
  }

  // Lookup order:
  //   1. this driver + this truck (normal case)
  //   2. this driver on ANY truck
  //   3. NEW: any open shift whose driver name matches ignoring case/spaces/punctuation
  // OLD: Steps 1-2 only. A shift saved as "matt " or "MATT" was never found again.
  // NEW: Step 3 catches those. It cannot match genuinely different spellings
  //      (e.g. "Mc" vs "Mwc") — add those drivers in Manage Drivers instead of "Other".
  const openFilter = { property: 'Status', status: { equals: 'In progress' } };
  const sorts = [{ property: 'Date', direction: 'descending' }];

  const tries = [
    { and: [ { property: 'Driver Name', select: { equals: driver } }, { property: 'Truck Number', select: { equals: truck } }, openFilter ] },
    { and: [ { property: 'Driver Name', select: { equals: driver } }, openFilter ] }
  ];

  let entry = null;
  for (const filter of tries) {
    const result = await notion(`databases/${databaseId}/query`, 'POST', apiKey, { filter, sorts, page_size: 1 });
    if (!result.ok) {
      console.error('Notion API error:', result.data);
      return res.status(500).json({ success: false, error: 'Failed to check incomplete entries' });
    }
    if (result.data.results.length > 0) {
      entry = result.data.results[0];
      break;
    }
  }

  if (!entry) {
    const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const allOpen = await queryAll(databaseId, apiKey, { filter: openFilter, sorts }, 300);
    entry = allOpen.find(e => squash(e.properties['Driver Name']?.select?.name) === squash(driver)) || null;
  }

  if (entry) {
    const shiftTruck = entry.properties['Truck Number']?.select?.name || '';
    return res.status(200).json({
      success: true,
      hasIncomplete: true,
      pageId: entry.id,
      startMileage: entry.properties['Mileage Start']?.number || 0,
      currentState: entry.properties['Current State']?.select?.name || '',
      date: entry.properties['Date']?.date?.start || '',
      // NEW: Which truck the open shift is on. The app uses this to tell the driver
      //      when it's a DIFFERENT truck than the one they picked.
      // OLD: Not returned — the driver unknowingly closed the other truck's shift
      //      with this truck's odometer reading.
      truck: shiftTruck,
      differentTruck: shiftTruck !== truck,
      // NEW: When the shift started. OLD: not returned, so Total Delivery Time could
      //      never be calculated and was blank on every finished trip.
      startTime: entry.properties['Start Time']?.rich_text?.[0]?.text?.content || '',
      createdTime: entry.created_time || '',
      // NEW: Job-site times already saved for this shift (so they survive an app reload).
      jobSiteArrival: entry.properties['Job Site Arrival']?.rich_text?.[0]?.text?.content || '',
      jobSiteDeparture: entry.properties['Job Site Departure']?.rich_text?.[0]?.text?.content || ''
    });
  }

  return res.status(200).json({
    success: true,
    hasIncomplete: false
  });
}

// Helper: Get Daily Trips
async function handleGetDailyTrips(req, res, apiKey, databaseId) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { truck, date } = req.query;
  // OLD: name used as typed. NEW: normalizeName, to match how shifts are now saved.
  const driver = normalizeName(req.query.driver);

  if (!driver || !truck || !date) {
    return res.status(400).json({ error: 'Missing required parameters' });
  }

  const response = await fetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    body: JSON.stringify({
      filter: {
        and: [
          {
            property: 'Driver Name',
            select: { equals: driver }
          },
          {
            property: 'Truck Number',
            select: { equals: truck }
          },
          {
            property: 'Date',
            date: { equals: date }
          },
          {
            property: 'Status',
            status: { equals: 'Done' }
          }
        ]
      }
    })
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('Notion API error:', data);
    return res.status(500).json({ success: false, error: 'Failed to fetch daily trips' });
  }

  const trips = data.results.map(entry => ({
    id: entry.id,
    startMileage: entry.properties['Mileage Start']?.number || 0,
    endMileage: entry.properties['Mileage End']?.number || 0,
    startState: entry.properties['Current State']?.select?.name || '',
    endState: entry.properties['State']?.select?.name || '',
    crossedStateLine: entry.properties['Crossed State Line']?.checkbox || false
  }));

  return res.status(200).json({
    success: true,
    trips: trips,
    totalTrips: trips.length
  });
}

// Helper: Get Last Mileage for a Truck
// OLD: Did not exist — starting mileage was always blank
// NEW: Queries Notion for the most recent Done entry filtered by truck number only.
//      Returns Mileage End so it can be pre-populated as the next shift's starting mileage.
//      Filtered by truck (not driver) because the odometer lives on the truck, not the person.
async function handleGetLastMileage(req, res, apiKey, databaseId) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { truck } = req.query;

  if (!truck) {
    return res.status(400).json({ error: 'Missing truck parameter' });
  }

  if (!databaseId) {
    return res.status(500).json({ error: 'Missing NOTION_MILEAGE_DB_ID configuration' });
  }

  const response = await fetch(`https://api.notion.com/v1/databases/${databaseId}/query`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    },
    body: JSON.stringify({
      filter: {
        and: [
          {
            property: 'Truck Number',
            select: { equals: truck }
          },
          {
            property: 'Status',
            status: { equals: 'Done' }
          }
        ]
      },
      sorts: [
        {
          // Sort by date descending to get the most recent completed shift
          property: 'Date',
          direction: 'descending'
        }
      ],
      page_size: 1
    })
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('Notion API error (get-last-mileage):', data);
    return res.status(500).json({ success: false, error: 'Failed to fetch last mileage' });
  }

  if (data.results && data.results.length > 0) {
    const entry = data.results[0];
    const lastEndMileage = entry.properties['Mileage End']?.number || null;
    const lastDate = entry.properties['Date']?.date?.start || '';
    const lastDriver = entry.properties['Driver Name']?.select?.name || '';

    return res.status(200).json({
      success: true,
      hasLastMileage: lastEndMileage !== null,
      lastEndMileage: lastEndMileage,
      lastDate: lastDate,
      lastDriver: lastDriver
    });
  }

  // No previous entry found for this truck — new shift will start blank
  return res.status(200).json({
    success: true,
    hasLastMileage: false,
    lastEndMileage: null
  });
}
