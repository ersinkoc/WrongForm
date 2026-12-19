# ADR 1643 — Giden HTTP istekleri için izin listesi kanıtı

Durum: Kabul edildi

## Bağlam

ASVS 1.3.6, giden isteklerde güvenilmeyen adres ve yol girdilerine uygulanan kuralları inceler. Genel taşıma ile özel servis taşımasının kapsamları farklıdır.

## Karar

Ortak `safeFetch` protokol, izinli host ve çözümlenen adres politikasını uygular. Takip edilmesine izin verilen yönlendirmelerde yeni hedefi denetler. PDF renderer ve Ollama istemcileri kurulum origin'ini ve kendi sabit API yollarını kullanır. İstek verileri bu yolları belirlemez.

## Sonuçlar

Ağ envanteri ortak host kuralını, sabit hedefli taşıma kurallarını ve kurulum ağ politikasını açıklar. Diğer bağlantı ailelerinde port ve yol denetimlerinin kapsamı ASVS kaydında açık kalır.
