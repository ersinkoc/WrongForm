# ADR 0870 — SCIM grup protokolü ve sayfalaması

Durum: Kabul edildi

## Bağlam

Dizin istemcisine grup kaynakları SCIM biçiminde, kuruluş kapsamlı ve sayfalı sunulmalıdır.

## Karar

Kuruluş işleminde ad filtresi, toplam ve grup üyelerini oku. Grup ve kullanıcı için yalnız SCIM kimliklerini kullan. Eklenti, oluşturma, yama ve liste girdisini tipli sonuç olarak döndürür. Yanıt kaydındaki üye bağlantıları kurulumun kanonik SCIM adresinden türetilir.

## Sonuçlar

Grup mesajları yerel üyelik veya genel hesap kimliğini açığa çıkarmaz.
