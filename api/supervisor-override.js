// NEW (Dec 2026): shared helpers incl. the supervisor PIN check.
const { notion, setCors, supervisorAuthorized, rejectUnauthorized } = require('../lib/notion-helpers');

module.exports = async (req, res) => {
  // OLD: CORS set inline with Allow-Headers '*'. NEW: shared setCors (allows x-supervisor-pin).
  setCors(res, 'POST,OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // NEW: Only supervisors with the PIN can edit entries.
  // OLD: No check — anyone with the app link could change any entry.
  if (!supervisorAuthorized(req)) {
    return rejectUnauthorized(res);
  }

  try {
    const { 
      entryId, 
      entryType, 
      changes, 
      supervisorName, 
      reason,
      originalDriver,
      originalTruck,
      originalDate
    } = req.body;

    if (!entryId || !entryType || !changes || !supervisorName || !reason) {
      return res.status(400).json({ 
        success: false, 
        error: 'Missing required fields: entryId, entryType, changes, supervisorName, reason' 
      });
    }

    const notionApiKey = process.env.NOTION_API_KEY;
    const changeLogDatabaseId = process.env.NOTION_CHANGE_LOG_DB_ID;

    if (!notionApiKey || !changeLogDatabaseId) {
      return res.status(500).json({ 
        success: false, 
        error: 'Missing environment variables' 
      });
    }

    // Step 1: Update the original entry
    const updatePayload = {
      properties: {}
    };

    // Build update payload based on changes
    for (const [field, values] of Object.entries(changes)) {
      // NEW: Skip blank values so clearing a box can't write NaN / empty into Notion.
      if (values.newValue === '' || values.newValue === null || values.newValue === undefined) continue;
      const { newValue, propertyType } = values;
      
      if (propertyType === 'number') {
        updatePayload.properties[field] = { number: parseFloat(newValue) };
      } else if (propertyType === 'select') {
        updatePayload.properties[field] = { select: { name: newValue } };
      } else if (propertyType === 'date') {
        updatePayload.properties[field] = { date: { start: newValue } };
      } else if (propertyType === 'rich_text') {
        updatePayload.properties[field] = { 
          rich_text: [{ text: { content: newValue } }] 
        };
      }
    }

    // OLD: Adding an ending mileage in Edit Entries left the shift "In progress",
    //      so it stayed open forever and kept blocking the driver.
    // NEW: When a supervisor sets Mileage End on a mileage entry, also mark it Done
    //      and log that status change too.
    if (entryType === 'mileage' && updatePayload.properties['Mileage End']) {
      const current = await notion(`pages/${entryId}`, 'GET', notionApiKey);
      const currentStatus = current.ok ? current.data.properties['Status']?.status?.name : null;
      if (currentStatus && currentStatus !== 'Done') {
        updatePayload.properties['Status'] = { status: { name: 'Done' } };
        changes['Status'] = { oldValue: currentStatus, newValue: 'Done', propertyType: 'status' };
      }
    }

    if (Object.keys(updatePayload.properties).length === 0) {
      return res.status(400).json({ success: false, error: 'No valid changes to save' });
    }

    // Update the original entry
    const updateRes = await fetch(`https://api.notion.com/v1/pages/${entryId}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${notionApiKey}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28'
      },
      body: JSON.stringify(updatePayload)
    });

    if (!updateRes.ok) {
      const errorData = await updateRes.json();
      console.error('Notion update error:', JSON.stringify(errorData));
      return res.status(500).json({ 
        success: false, 
        error: 'Failed to update entry'
      });
    }

    // Step 2: Create change log entries (one for each field changed)
    const changeLogPromises = [];

    for (const [field, values] of Object.entries(changes)) {
      const { oldValue, newValue } = values;
      
      const changeLogEntry = {
        parent: { database_id: changeLogDatabaseId },
        properties: {
          'Entry Type': {
            select: { name: entryType === 'mileage' ? 'Mileage' : 'Fuel' }
          },
          'Original Entry ID': {
            rich_text: [{ text: { content: entryId } }]
          },
          'Driver Name': {
            rich_text: [{ text: { content: originalDriver || 'Unknown' } }]
          },
          'Truck Number': {
            rich_text: [{ text: { content: originalTruck || 'Unknown' } }]
          },
          'Date': {
            date: { start: originalDate || new Date().toISOString().split('T')[0] }
          },
          // OLD: 'Field Changed' — Notion's column is actually named 'Field Change',
          //      so every log write failed and no edit was ever recorded.
          // NEW: 'Field Change' (matches Notion exactly).
          'Field Change': {
            select: { name: field }
          },
          'Old Value': {
            rich_text: [{ text: { content: String(oldValue) } }]
          },
          'New Value': {
            rich_text: [{ text: { content: String(newValue) } }]
          },
          'Supervisor Name': {
            rich_text: [{ text: { content: supervisorName } }]
          },
          'Reason': {
            rich_text: [{ text: { content: reason } }]
          }
        }
      };

      // Create change log entry
      const logPromise = fetch('https://api.notion.com/v1/pages', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${notionApiKey}`,
          'Content-Type': 'application/json',
          'Notion-Version': '2022-06-28'
        },
        body: JSON.stringify(changeLogEntry)
      });

      changeLogPromises.push(logPromise);
    }

    // OLD: await Promise.all(changeLogPromises) — fetch() doesn't throw on a Notion
    //      error, so failed log writes were silently ignored and the app said "logged".
    // NEW: Checks each response and reports how many log rows actually saved.
    const logResponses = await Promise.all(changeLogPromises);
    let logFailures = 0;
    for (const r of logResponses) {
      if (!r.ok) {
        logFailures += 1;
        console.error('Change log write failed:', JSON.stringify(await r.json().catch(() => ({}))));
      }
    }

    return res.status(200).json({
      success: true,
      message: logFailures === 0 ? 'Entry updated and change log created' : 'Entry updated, but the change log could not be saved',
      changesCount: Object.keys(changes).length,
      logFailures
    });

  } catch (error) {
    console.error('Server error:', error);
    return res.status(500).json({ 
      success: false, 
      // OLD: also returned error.stack. NEW: removed — it exposed server internals to anyone.
      error: error.message
    });
  }
};
