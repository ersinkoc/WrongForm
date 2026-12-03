# ADR 0418 — Türk kimlik, vergi ve IBAN biçimleri

Durum: Kabul edildi

## Bağlam

Formlarda Türkiye kimlik ve vergi numaraları ile Türkiye IBAN biçimi kontrol edilmeli. Kimlik numarası iki kontrol hanesi içerir, vergi numarası ayrı bir 10 haneli numaradır. [T.C. kimlik numarası tanımı](https://tdmsvs.saglik.gov.tr/TR%2C51198/tc-kimlik-numarasi.html), [GİB vergi kimlik numarası genelgesi](https://gib.gov.tr/mevzuat/kanun/453/icgenelge/648).

## Karar

TCKN son iki hanesi için ilk dokuz hanenin tek/çift konum toplamlarından ve ilk on hane toplamından yararlanılır. VKN son hanesi için ilk dokuz haneye konuma bağlı kaydırma, ikinin kuvvetiyle ağırlıklandırma ve mod 9 uygulanır. İki alan metin biçimindedir ve PII işareti taşır. Ortak işlevler tarayıcı, sunucu ve WFX tarafından kullanılır.

TR IBAN biçimi `TR`, 2 kontrol hanesi, 5 banka hanesi, `0` rezerv hanesi ve 16 alfasayısal hesap karakterinden oluşur. `@oxog/vld` MOD97-10 kontrolünü sağlar. [TCMB IBAN Tebliği](https://www.tcmb.gov.tr/wps/wcm/connect/c8357e06-1ab6-4c49-8352-7b9c19fcb77e/Teblig%2B2021_5.pdf?MOD=AJPERES), [SWIFT IBAN Registry](https://www.swift.com/sites/default/files/files/iban-registry-v101.pdf#page=91).

## Sonuçlar

Kontroller çevrimdışı matematiksel biçimi doğrular. Testler kimlik ve vergi numaraları için sentetik değerler, IBAN için SWIFT kayıt örneği kullanır. Eklenti ağ izni gerektirmez.
