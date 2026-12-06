# ADR 0560 — Yerleşim düzenleyicisinden şablon yayımlama

Durum: Kabul edildi

## Bağlam

Çalışma alanındaki fiziksel konumlar, form bağları ve kaynak seçimi tek şablon sürümü olarak saklanmalı.

## Karar

Etkin eklentinin builder girişi, seçili kaynak ve düzenlemelerden doğrulanmış şablon tanımı üretir. İlk yayın kaynak kapsamlı tekrar anahtarı kullanır. Sonraki yayınlar son kaydın ETag'i ile yapılır. Giden isteğin çalışma kopyası kaydedilir. Daha sonra değişen düzenlemeler açık kalır.

## Sonuçlar

Kullanıcı çalışma alanından şablon adı ve yazı tipini ayarlayıp yayımlanmış PDF provasını indirir. Kaynak değişikliği aynı oturumdaki yayın ve düzenleme bağlamını korur.
