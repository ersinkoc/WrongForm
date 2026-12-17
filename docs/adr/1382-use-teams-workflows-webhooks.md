# ADR 1382 — Microsoft Teams Workflows webhooks

Durum: Önerildi

## Bağlam

Faz 8, Microsoft Teams kanalına gelen webhook ile bildirim ister. Microsoft, Office 365 Connectors’ı Mayıs 2026’da kapattı. Teams Workflows gelen webhook’ları Power Automate üzerinden çalışır. Microsoft, `/direct/workflows/` ve `/direct/cu/{n}/workflows/` tetikleyici yollarını destekler.

- [Microsoft’un bağlayıcı geçiş takvimi](https://devblogs.microsoft.com/microsoft365dev/retirement-of-office-365-connectors-within-microsoft-teams/)
- [Teams webhook kurulumu](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook)
- [Power Automate tetikleyici URL güncellemesi](https://learn.microsoft.com/en-us/troubleshoot/power-platform/power-automate/flow-run-issues/triggers-troubleshoot#update-to-http-or-teams-webhook-trigger-flow-url)

## Karar

Teams Workflows’un imzalı webhook URL’si kuruluş sırrı olarak saklanır. Ağ yetkisi yalnız Microsoft’un `*.api.powerplatform.com` alanındaki HTTPS webhook tetikleyicilerini kapsar. Tetikleyici yolu ve imza parametreleri doğrulanır. Mevcut genel ağ ve yönlendirme kısıtları korunur.

Adaptive Card yalnız yeni yanıt, görev ve iş akışı referanslarını taşır. Yanıt değerleri, alıcı verileri, dosyalar ve kimlik bilgileri kartta yer almaz. Yanıt ve görev teslimi kuruluş yöneticisi tarafından ayrı ayrı etkinleştirilir. İş akışı teslimi yayıncı yetkilerini yeniden denetler.

## Sonuçlar

Power Automate HTTP kabulü iş akışına `sent` sonucunu verir. Kartın kanala gönderilmesi Microsoft akışında asenkron gerçekleşir. Kanal hedefi Microsoft Workflows ayarlarında yönetilir. URL, sağlayıcı yanıtı ve tanılama verisi aracılığıyla açığa çıkmaz.
