using System.Net.Http.Json;
using System.Text.Json;

namespace Jellyfin.Plugin.WizarrRequests;

public sealed record InviteResult(string Url, DateTimeOffset? Expires);

/// <summary>Wizarr was not reached or said no, so there is certainly no invitation.</summary>
public sealed class NotInvitedException(string message) : Exception(message);

public sealed class WizarrClient
{
    public static void Validate(PluginConfiguration config)
    {
        if (!Uri.TryCreate(config.WizarrApiUrl, UriKind.Absolute, out var api) || api.Scheme is not ("http" or "https") || !string.IsNullOrEmpty(api.UserInfo) || !string.IsNullOrEmpty(api.Query)) throw new RequestError(503, "Configure a valid Wizarr API address first.");
        if (!Uri.TryCreate(config.WizarrPublicUrl, UriKind.Absolute, out var external) || external.Scheme != "https" || !string.IsNullOrEmpty(external.UserInfo) || !string.IsNullOrEmpty(external.Query) || !string.IsNullOrEmpty(external.Fragment)) throw new RequestError(503, "Configure a public HTTPS Wizarr address first.");
        if (string.IsNullOrWhiteSpace(config.WizarrApiKey) || config.ServerId < 1 || config.LibraryIds.Length == 0 || config.LibraryIds.Any(x => x < 1)) throw new RequestError(503, "Configure the Wizarr key, server and explicit allowed libraries first.");
    }

    public async Task<InviteResult> Create(PluginConfiguration config, CancellationToken cancellationToken)
    {
        Validate(config);
        using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(20) };
        client.DefaultRequestHeaders.Add("X-API-Key", config.WizarrApiKey);
        await CheckLibraries(client, config, cancellationToken);
        // In Wizarr, unlimited controls INVITE REUSE, not account lifetime. False is essential.
        using var response = await Send(() => client.PostAsJsonAsync(config.WizarrApiUrl.TrimEnd('/') + "/api/invitations", new {
            server_ids = new[] { config.ServerId }, library_ids = config.LibraryIds, expires_in_days = 7,
            unlimited = false, duration = "unlimited", allow_downloads = false, allow_live_tv = false, allow_mobile_uploads = false
        }, cancellationToken));
        if (response.StatusCode != System.Net.HttpStatusCode.Created) throw new HttpRequestException("Wizarr did not confirm invitation creation.");
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        var invitation = document.RootElement.GetProperty("invitation");
        var code = invitation.GetProperty("code").GetString() ?? "";
        if (code.Length is < 6 or > 64 || code.Any(c => !char.IsAsciiLetterOrDigit(c))) throw new HttpRequestException("Wizarr returned an invalid invitation code.");
        DateTimeOffset? expires = null;
        if (invitation.TryGetProperty("expires", out var expiry) && DateTimeOffset.TryParse(expiry.GetString(), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out var parsed)) expires = parsed;
        return new(config.WizarrPublicUrl.TrimEnd('/') + "/j/" + Uri.EscapeDataString(code), expires);
    }

    // Wizarr can accept an ID it does not know and then open every library, so look before asking.
    private static async Task CheckLibraries(HttpClient client, PluginConfiguration config, CancellationToken cancellationToken)
    {
        HashSet<int> known;
        try
        {
            using var response = await Send(() => client.GetAsync(config.WizarrApiUrl.TrimEnd('/') + "/api/libraries", cancellationToken));
            response.EnsureSuccessStatusCode();
            using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            known = document.RootElement.GetProperty("libraries").EnumerateArray()
                .Where(x => x.GetProperty("server_id") is { ValueKind: JsonValueKind.Number } server && server.GetInt32() == config.ServerId)
                .Select(x => x.GetProperty("id").GetInt32()).ToHashSet();
        }
        catch (Exception e) when (e is not NotInvitedException) { throw new NotInvitedException("Wizarr did not list its libraries. Check the Wizarr API URL and that Wizarr runs well."); }
        var missing = config.LibraryIds.Where(x => !known.Contains(x)).ToArray();
        if (missing.Length > 0) throw new NotInvitedException($"Wizarr has no library {string.Join(", ", missing)} on server {config.ServerId}. Correct the IDs in the connection settings.");
    }

    // A timeout, a broken connection or a server error may hide a finished invitation. These cannot.
    private static async Task<HttpResponseMessage> Send(Func<Task<HttpResponseMessage>> request)
    {
        HttpResponseMessage response;
        try { response = await request(); }
        catch (HttpRequestException e) when (e.HttpRequestError is HttpRequestError.NameResolutionError or HttpRequestError.ConnectionError or HttpRequestError.SecureConnectionError)
        {
            throw new NotInvitedException("Wizarr could not be reached. Check the Wizarr API URL.");
        }
        var status = (int)response.StatusCode;
        if (status is < 300 or >= 500 or 408) return response;
        response.Dispose();
        throw new NotInvitedException(status switch {
            401 or 403 => $"Wizarr refused the API key (HTTP {status}).",
            400 => "Wizarr did not accept the invitation (HTTP 400). Check the API key and the server ID.",
            < 400 => $"The Wizarr API URL leads to another page (HTTP {status}). Use the address without a login in front of it.",
            _ => $"Wizarr did not accept the invitation (HTTP {status}). Check the Wizarr API URL."
        });
    }
}
