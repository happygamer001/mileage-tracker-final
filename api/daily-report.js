// Daily Job Report API Endpoint
// Handles batch manager daily report submissions

// NEW (Dec 2026): shared helpers incl. the supervisor PIN check.
const { setCors, supervisorAuthorized, rejectUnauthorized } = require('../lib/notion-helpers');

// OLD: Only drivers 1-5 were saved (hard-coded `index < 5`); the roster has 8.
// NEW: Notion now has Driver 1-10 columns (added Dec 2026), so up to 10 are saved.
//      If more than 10 are ever marked, the extras are added to "Issues Presented"
//      so nobody is silently dropped.
const MAX_REPORT_DRIVERS = 10;

module.exports = async (req, res) => {
  // OLD: CORS set inline. NEW: shared setCors (also allows the x-supervisor-pin header).
  setCors(res, 'GET,OPTIONS,POST');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // NEW: Batch reports can only be submitted with the supervisor PIN.
  if (!supervisorAuthorized(req)) {
    return rejectUnauthorized(res);
  }

  try {
    const notionApiKey = process.env.NOTION_API_KEY;
    const databaseId = process.env.NOTION_DAILY_REPORT_DB_ID;

    if (!notionApiKey) {
      console.error('Missing NOTION_API_KEY');
      return res.status(500).json({ success: false, error: 'Server configuration error: Missing API key' });
    }

    if (!databaseId) {
      console.error('Missing NOTION_DAILY_REPORT_DB_ID');
      return res.status(500).json({ success: false, error: 'Server configuration error: Missing database ID' });
    }

    const {
      name,
      date,
      yardsOut,
      tripsOut,
      drivers,       // Array: [{name, status, hours}, ...]
                     // status values: "Full Day" | "Half Day" | "Absent"
      fuelReading,
      issues,
      preparedBy,
      timestamp,
      // NEW: Plant breakdown fields — sent when batch manager checks the
      //      "Plant Breakdown" box on the daily report form.
      // OLD: Did not exist.
      // NEW: plantBreakdown is a boolean gate; plantMaterials is an array of
      //      { name, amount, type } objects (already filtered to amount > 0 by the frontend).
      plantBreakdown,
      plantMaterials  // Array: [{ name, amount, type }, ...]
    } = req.body;

    console.log('Received daily report:', { name, date, yardsOut, tripsOut, drivers, fuelReading, issues });

    if (!date) {
      return res.status(400).json({ success: false, error: 'Missing required field: date' });
    }

    if (!name) {
      return res.status(400).json({ success: false, error: 'Missing required field: name (batch manager)' });
    }

    const properties = {
      'Name': {
        title: [{ text: { content: `Daily Report - ${date}` } }]
      },
      'Report Date': {
        date: { start: date }
      },
      'Submitted By': {
        rich_text: [{ text: { content: name || preparedBy || 'Unknown' } }]
      }
    };

    if (yardsOut !== undefined && yardsOut !== null && yardsOut !== '') {
      const yards = parseFloat(yardsOut);
      if (!isNaN(yards)) properties['Total Yards Out'] = { number: yards };
    }

    if (tripsOut !== undefined && tripsOut !== null && tripsOut !== '') {
      const trips = parseFloat(tripsOut);
      if (!isNaN(trips)) properties['Trips Out'] = { number: trips };
    }

    if (fuelReading !== undefined && fuelReading !== null && fuelReading !== '') {
      const fuel = parseFloat(fuelReading);
      if (!isNaN(fuel)) properties['End of Day Fuel Reading'] = { number: fuel };
    }

    // NEW: Drivers beyond MAX_REPORT_DRIVERS are listed in Issues so they aren't lost.
    let issuesText = issues || '';
    if (Array.isArray(drivers) && drivers.length > MAX_REPORT_DRIVERS) {
      const extra = drivers.slice(MAX_REPORT_DRIVERS)
        .map(d => `${d.name}: ${d.status}${d.status !== 'Absent' ? ` (${d.hours} hrs)` : ''}`)
        .join('; ');
      issuesText = `${issuesText ? issuesText + '\n' : ''}Additional drivers: ${extra}`;
    }

    if (issuesText) {
      properties['Issues Presented'] = {
        rich_text: [{ text: { content: issuesText.slice(0, 2000) } }]
      };
    }

    // -------------------------------------------------------
    // DRIVER PROCESSING — now includes status (Full Day / Half Day / Absent)
    // -------------------------------------------------------
    // Valid status values that must match your Notion select options exactly:
    const VALID_STATUSES = ['Full Day', 'Half Day', 'Absent'];

    if (drivers && Array.isArray(drivers)) {
      drivers.forEach((driver, index) => {
        if (index < MAX_REPORT_DRIVERS && driver.name) { // OLD: index < 5
          const driverNum = index + 1;

          // Driver name
          properties[`Driver ${driverNum} Name`] = {
            rich_text: [{ text: { content: driver.name } }]
          };

          // Driver status — sent as a Select property in Notion
          // Make sure your Notion DB has a Select column named "Driver N Status"
          // with options: Full Day, Half Day, Absent
          if (driver.status && VALID_STATUSES.includes(driver.status)) {
            properties[`Driver ${driverNum} Status`] = {
              select: { name: driver.status }
            };
          }

          // Driver hours — only meaningful for Full Day / Half Day
          if (
            driver.status !== 'Absent' &&
            driver.hours !== undefined &&
            driver.hours !== null &&
            driver.hours !== ''
          ) {
            const hours = parseFloat(driver.hours);
            if (!isNaN(hours)) {
              properties[`Driver ${driverNum} Hours`] = { number: hours };
            }
          }
        }
      });
    }

    console.log('Notion properties:', JSON.stringify(properties, null, 2));

    const response = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${notionApiKey}`,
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
      console.error('Notion API error:', JSON.stringify(data, null, 2));
      return res.status(400).json({
        success: false,
        error: 'Database property mismatch',
        details: data.message || '',
        hint: 'Check that Notion database has correct property names and types'
      });
    }

    console.log('Successfully created daily report in Notion');

    // -------------------------------------------------------
    // PLANT BREAKDOWN — write one row per material to the
    // Plant Breakdown Material Tracker database.
    // NEW: Runs only when plantBreakdown === true and at least
    //      one material has an amount. Each material becomes its
    //      own Notion page in NOTION_PLANT_BREAKDOWN_DB_ID.
    // OLD: Did not exist.
    // -------------------------------------------------------
    const plantBreakdownDbId = process.env.NOTION_PLANT_BREAKDOWN_DB_ID;
    // NEW: Names of materials that failed to save, returned to the app.
    // OLD: Failures were only logged on the server and the app said "success".
    const failedMaterials = [];

    if (plantBreakdown && Array.isArray(plantMaterials) && plantMaterials.length > 0 && plantBreakdownDbId) {
      const materialWrites = plantMaterials.map(async (mat) => {
        const matProperties = {
          // Title column — material name
          'Material': {
            title: [{ text: { content: mat.name || 'Unknown' } }]
          },
          'Amount': {
            number: parseFloat(mat.amount) || 0
          },
          'Report Date': {
            date: { start: date }
          },
          'Batch Manager': {
            rich_text: [{ text: { content: name || preparedBy || 'Unknown' } }]
          },
          // 'Standard' or 'Custom' — must match Notion select options exactly
          'Material Type': {
            select: { name: mat.type === 'Custom' ? 'Custom' : 'Standard' }
          },
          // Links this row back to the daily report for easy lookup
          'Daily Report Ref': {
            rich_text: [{ text: { content: `Daily Report - ${date}` } }]
          }
        };

        const matResponse = await fetch('https://api.notion.com/v1/pages', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${notionApiKey}`,
            'Content-Type': 'application/json',
            'Notion-Version': '2022-06-28'
          },
          body: JSON.stringify({
            parent: { database_id: plantBreakdownDbId },
            properties: matProperties
          })
        });

        if (!matResponse.ok) {
          const matError = await matResponse.json();
          console.error(`Failed to write plant material "${mat.name}":`, JSON.stringify(matError, null, 2));
          // Non-fatal for the daily report itself, but now reported back to the app.
          failedMaterials.push(mat.name || 'Unknown');
        } else {
          console.log(`Plant material "${mat.name}" recorded (amount: ${mat.amount})`);
        }
      });

      // Run all material writes in parallel; failures are logged but do not
      // block the main daily report success response.
      await Promise.allSettled(materialWrites);
    } else if (plantBreakdown && Array.isArray(plantMaterials) && plantMaterials.length > 0 && !plantBreakdownDbId) {
      console.warn('plantBreakdown was true but NOTION_PLANT_BREAKDOWN_DB_ID is not set — skipping material rows');
      // NEW: Report it. OLD: silently skipped, so the tracker stayed empty with no warning.
      failedMaterials.push(...plantMaterials.map(m => m.name || 'Unknown'));
    }

    return res.status(200).json({
      success: true,
      message: failedMaterials.length === 0
        ? 'Daily report submitted successfully'
        : `Daily report saved, but these plant breakdown amounts did not save: ${failedMaterials.join(', ')}`,
      pageId: data.id,
      failedMaterials
    });

  } catch (error) {
    console.error('Error in daily report API:', error);
    return res.status(500).json({
      success: false,
      error: 'Internal server error',
      details: error.message
    });
  }
};
