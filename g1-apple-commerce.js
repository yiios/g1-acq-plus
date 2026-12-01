/* Rewrite only the new-subscription SKU in AppleCommerce transactions:prepare requests. */
"use strict";

(function () {
  var KEY = "g1.sku.mappings.v1";
  var SOURCE_SKU = "g1.ios.30tb.ai.pro.m";
  var URL_PATTERN = /^https:\/\/applecommerce-pa\.googleapis\.com\/v1\/transactions:prepare(?:\?.*)?$/;
  var url = typeof $request === "object" && $request ? $request.url : "";

  if (typeof url !== "string" || !URL_PATTERN.test(url)) {
    $done({});
    return;
  }

  var mapping = loadTarget();
  if (!mapping) {
    $done({});
    return;
  }

  var originalBody = typeof $request.body === "string" ? $request.body : null;
  if (!originalBody) {
    $done({});
    return;
  }

  try {
    var bytes = toBytes(originalBody);
    var topFields = parseFields(bytes, 0, bytes.length);
    var fieldFive = findField(topFields, 5, 2);
    if (!fieldFive) {
      $done({});
      return;
    }

    var inner = bytes.slice(fieldFive.payloadStart, fieldFive.payloadEnd);
    var innerFields = parseFields(inner, 0, inner.length);
    var skuField = findField(innerFields, 1, 2);
    if (!skuField) {
      $done({});
      return;
    }

    var currentSku = bytesToString(inner.slice(skuField.payloadStart, skuField.payloadEnd));
    if (currentSku !== SOURCE_SKU || mapping.from !== SOURCE_SKU) {
      $done({});
      return;
    }

    var rewrittenInner = replaceField(inner, skuField, stringToBytes(mapping.to));
    var rewrittenBody = replaceField(bytes, fieldFive, rewrittenInner);
    console.log("[g1-apple-commerce] " + mapping.from + " -> " + mapping.to + " bytes=" + originalBody.length + " -> " + rewrittenBody.length);
    $done({ body: bytesToString(rewrittenBody) });
  } catch (error) {
    console.log("[g1-apple-commerce] rewrite skipped: " + String(error && error.message || error));
    $done({});
  }

  function loadTarget() {
    try {
      if (typeof $persistentStore === "undefined" || typeof $persistentStore.read !== "function") return null;
      var config = JSON.parse($persistentStore.read(KEY) || "{}");
      if (!config || config.schemaVersion !== 1 || !Array.isArray(config.rules)) return null;
      for (var index = 0; index < config.rules.length; index += 1) {
        var rule = config.rules[index];
        if (rule && rule.enabled === true && rule.match === "exact" &&
            rule.from === SOURCE_SKU && typeof rule.to === "string" &&
            rule.to.indexOf("com.google.GoogleMobile.") === 0) {
          return { from: rule.from, to: rule.to };
        }
      }
    } catch (error) {
      return null;
    }
    return null;
  }

  function readVarint(bytes, start) {
    var value = 0;
    var shift = 0;
    var pos = start;
    while (pos < bytes.length) {
      var byte = bytes[pos];
      pos += 1;
      value += (byte & 0x7f) * Math.pow(2, shift);
      if (!(byte & 0x80)) return { value: value, start: start, pos: pos };
      shift += 7;
      if (shift > 49) throw new Error("varint too long");
    }
    throw new Error("varint eof");
  }

  function encodeVarint(value) {
    var out = [];
    var number = value;
    while (number >= 128) {
      out.push((number % 128) + 128);
      number = Math.floor(number / 128);
    }
    out.push(number);
    return out;
  }

  function parseFields(bytes, start, end) {
    var fields = [];
    var pos = start;
    while (pos < end) {
      var tagStart = pos;
      var tag = readVarint(bytes, pos);
      pos = tag.pos;
      var field = Math.floor(tag.value / 8);
      var wire = tag.value % 8;
      if (wire === 0) {
        var varint = readVarint(bytes, pos);
        pos = varint.pos;
        fields.push({ field: field, wire: wire, start: tagStart, end: pos });
      } else if (wire === 1) {
        pos += 8;
        fields.push({ field: field, wire: wire, start: tagStart, end: pos });
      } else if (wire === 2) {
        var length = readVarint(bytes, pos);
        var payloadStart = length.pos;
        var payloadEnd = payloadStart + length.value;
        if (payloadEnd > end) throw new Error("field overflow");
        pos = payloadEnd;
        fields.push({ field: field, wire: wire, start: tagStart, lengthStart: length.start,
          payloadStart: payloadStart, payloadEnd: payloadEnd, end: payloadEnd });
      } else if (wire === 5) {
        pos += 4;
        fields.push({ field: field, wire: wire, start: tagStart, end: pos });
      } else {
        throw new Error("unsupported wire type");
      }
      if (pos > end) throw new Error("field eof");
    }
    return fields;
  }

  function findField(fields, number, wire) {
    for (var index = 0; index < fields.length; index += 1) {
      if (fields[index].field === number && fields[index].wire === wire) return fields[index];
    }
    return null;
  }

  function replaceField(bytes, field, payload) {
    return bytes.slice(0, field.lengthStart)
      .concat(encodeVarint(payload.length), payload, bytes.slice(field.payloadEnd));
  }

  function stringToBytes(value) {
    var out = [];
    for (var index = 0; index < value.length; index += 1) out.push(value.charCodeAt(index) & 0xff);
    return out;
  }

  function bytesToString(bytes) {
    var parts = [];
    for (var index = 0; index < bytes.length; index += 0x8000) {
      parts.push(String.fromCharCode.apply(null, bytes.slice(index, index + 0x8000)));
    }
    return parts.join("");
  }

  function toBytes(value) {
    var out = [];
    for (var index = 0; index < value.length; index += 1) out.push(value.charCodeAt(index) & 0xff);
    return out;
  }
})();
