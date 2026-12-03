# ADR 0402 — Form için tema seçimi

Durum: Kabul edildi

## Bağlam

Kuruluş tema kayıtları yöneticiye aittir. Formu düzenleyebilen çalışma alanı üyesinin tema seçmek için yönetici olmasına gerek yoktur.

## Karar

`GET /api/v1/forms/{id}/theme-options`, formun `forms:edit` izniyle etkin tema adlarını sayfalar ve o formun seçili temasını ayrı alanda verir. Seçili tema arşivlenmişse adı ve arşiv durumu korunur.

Atama mevcut koşullu form metadata güncellemesini kullanır. Yeni tema etkin ve aynı tenant'a ait olmalıdır. Tema seçimi `null` ile kuruluş varsayılanına döner.

## Sonuçlar

Çalışma alanı üyesi sadece erişebildiği formun seçimini yönetir. Taslak revizyonu ve yayımlanmış sürüm aynı kalır.
